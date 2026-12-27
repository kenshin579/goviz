package naming_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/naming"
)

// started makes a trace of a program from comments in its source. "go: main.f 2 main.g"
// says that goroutine 1 starts goroutine 2 on that line of main.f, with main.g as its
// function. More functions after that are the ones of a library in between, innermost
// first. "at: main.g 2" says that goroutine 2 is seen on that line of main.g.
// Goroutines from 100 on are in no run.
func started(source string) *model.TraceSummary {
	sum := &model.TraceSummary{Sites: []model.Frame{{}}, Stacks: [][]model.Frame{nil}, Runs: []model.Run{{}}}
	add := func(id int64, name string) {
		if !slices.ContainsFunc(sum.Goroutines, func(g model.Goroutine) bool { return g.ID == id }) {
			sum.Goroutines = append(sum.Goroutines, model.Goroutine{ID: id, Name: name})
			if id < 100 {
				sum.Runs[0].Goroutines = append(sum.Runs[0].Goroutines, id)
			}
		}
	}
	stack := func(frames ...model.Frame) int {
		sum.Stacks = append(sum.Stacks, frames)
		return len(sum.Stacks) - 1
	}
	add(1, "")
	for i, line := range strings.Split(source, "\n") {
		_, comment, _ := strings.Cut(line, "// ")
		words := strings.Fields(comment)
		if len(words) < 3 || words[0] != "go:" && words[0] != "at:" {
			continue
		}
		at := model.Frame{Func: words[1], File: "/app/main.go", Line: i + 1, Own: true}
		var id int64
		fmt.Sscan(words[2], &id)
		if words[0] == "at:" {
			add(id, "")
			sum.Events = append(sum.Events, model.Event{Kind: model.EventBlock, GoID: id, Stack: stack(at)})
			continue
		}
		add(id, words[3])
		var by []model.Frame
		for _, fn := range words[4:] {
			by = append(by, model.Frame{Func: fn, File: "/go/lib.go", Line: 1})
		}
		sum.Events = append(sum.Events, model.Event{Kind: model.EventCreate, GoID: id, By: 1, ByStack: stack(append(by, at)...)})
	}
	return sum
}

func labels(sum *model.TraceSummary) []string {
	var got []string
	for _, g := range sum.Goroutines {
		name := g.Label
		if g.Nth > 0 {
			name += fmt.Sprint(" ", g.Nth)
		}
		got = append(got, name)
	}
	return got
}

func TestLabels(t *testing.T) {
	for _, tt := range []struct {
		name, source string
		want         []string // of all goroutines but the first
		bare         []string // the same without the source
	}{
		{"named functions", `package main

func main() {
	jobs := make(chan int)
	go worker(jobs) // go: main.main 2 main.worker
	go worker(jobs) // go: main.main 3 main.main.gowrap1
	s := &server{}
	go s.run() // go: main.main 4 main.(*server).run
}

func worker(jobs chan int) {}

type server struct{}

func (s *server) run() {}
`, []string{"worker 1", "worker 2", "s.run"}, []string{"worker", "main:6", "server.run"}},
		{"literal that only calls one", `package main

import "sync"

func main() {
	var wg sync.WaitGroup
	go func() { // go: main.main 2 main.main.func1
		defer wg.Done()
		worker(1)
	}()
	wg.Go(func() { worker(2) }) // go: main.main 3 sync.(*WaitGroup).Go.func1 sync.(*WaitGroup).Go
	wg.Go(idle) // go: main.main 4 sync.(*WaitGroup).Go.func1 sync.(*WaitGroup).Go
	go func() { println() }() // go: main.main 5 main.main.func3
	go func() { // go: main.main 6 main.main.func4
		worker(1)
		worker(2)
	}()
}

func worker(n int) {}
func idle() {}
`, []string{"worker 1", "worker 2", "idle", "main:13", "main:14"}, []string{"main:7", "main:11", "main:12", "main:13", "main:14"}},
		{"only one in its function", `package main

func main() {
	go func() { println(1); println(2) }() // go: main.main 2 main.main.func1
	later()
	two()
	(&server{}).start()
}

func later() {
	go func() { println(1); println(2) }() // go: main.later 3 main.later.func1
}

func two() {
	go func() { println(1); println(2) }() // go: main.two 4 main.two.func1
	go func() { println(3); println(4) }() // go: main.two 5 main.two.func2
}

type server struct{}

func (s *server) start() {
	go func() { println(1); println(2) }() // go: main.(*server).start 6 main.(*server).start.func1
}
`, []string{"main:4", "later", "two:15", "two:16", "server.start"}, []string{"main:4", "later:11", "two:15", "two:16", "server.start:22"}},
		// later runs in one goroutine and starts another.
		{"a borrowed name gives way", `package main

func main() {
	go later() // go: main.main 2 main.later
}

func later() {
	go func() { println(1); println(2) }() // go: main.later 3 main.later.func1
}
`, []string{"later", "later:8"}, []string{"later", "later:8"}},
		{"function in a variable", `package main

func main() { start(worker) }

func start(f func()) {
	go f() // go: main.start 2 main.worker
}

func worker() {}
`, []string{"worker"}, []string{"worker"}},
		{"two on a line", `package main

func main() {
	go a(); go b() // go: main.main 2 main.main.gowrap1
}

func a() {}
func b() {}
`, []string{"main:4"}, []string{"main:4"}},
		{"tests", `package main

import "testing"

func TestCases(t *testing.T) {
	t.Run("empty", check) // go: main.TestCases 2 testing.tRunner testing.(*T).Run
	t.Run("the name of this one is too long to show", check) // go: main.TestCases 3 testing.tRunner testing.(*T).Run
	go func() { println(1); println(2) }() // go: main.TestCases 4 main.TestCases.func1
}

func check(t *testing.T) {}
`, []string{"empty", "func:7", "func:8"}, []string{"func:6", "func:7", "func:8"}},
		// Serve starts a goroutine for every connection, and that calls back.
		{"started deep in a library", `package main

import "net/http"

func main() {
	http.ListenAndServe("", http.HandlerFunc(serve)) // go: main.main 2 net/http.(*conn).serve net/http.(*Server).Serve net/http.ListenAndServe
}

func serve(w http.ResponseWriter, r *http.Request) {
	select {} // at: main.serve 2
}
`, []string{"serve"}, []string{"serve"}},
		{"never seen being started", `package main

func main() {
	go worker()
	go func() {
		select {} // at: main.main.func1 3
	}()
	go func() {
		worker() // at: main.main.func2 4
	}()
}

func worker() {
	select {} // at: main.worker 2
}
`, []string{"main:5", "worker 1", "worker 2"}, []string{"main.func1", "main.func2", "worker"}},
		{"in no run", `package main

func main() {
	get() // go: main.main 100 net/http.(*persistConn).readLoop net/http.(*Transport).dialConn
	get() // go: main.main 101 net/http.(*persistConn).readLoop net/http.(*Transport).dialConn
	go readLoop() // go: main.main 2 main.readLoop
}
`, []string{"http.persistConn.readLoop 1", "http.persistConn.readLoop 2", "readLoop"}, []string{"http.persistConn.readLoop 1", "http.persistConn.readLoop 2", "readLoop"}},
		{"type parameters", `package main

func main() {
	go collect[int]() // go: main.main 2 main.collect[...]
}

func collect[T any]() {}
`, []string{"collect[int]"}, []string{"collect"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			sum := started(tt.source)
			naming.Name(sum, func(string) map[string][]byte { return map[string][]byte{"main.go": []byte(tt.source)} })
			if got := labels(sum)[1:]; !slices.Equal(got, tt.want) {
				t.Errorf("got %q, want %q", got, tt.want)
			}
			sum = started(tt.source)
			naming.Name(sum, func(string) map[string][]byte { return nil })
			if got := labels(sum)[1:]; !slices.Equal(got, tt.bare) {
				t.Errorf("without source got %q, want %q", got, tt.bare)
			}
		})
	}
}

func TestLabelOfTheFirstGoroutine(t *testing.T) {
	for _, tt := range []struct {
		seen []string
		want string
	}{
		{nil, "main"},
		{[]string{"main.main"}, "main"},
		{[]string{"example.com/app.TestMain"}, "TestMain"},
		{[]string{"example.com/app.ExampleA", "example.com/app.ExampleB"}, "main"}, // one after the other
	} {
		var source strings.Builder
		for _, fn := range tt.seen {
			fmt.Fprintf(&source, "// at: %s 1\n", fn)
		}
		sum := started(source.String())
		naming.Name(sum, func(string) map[string][]byte { return nil })
		if got := labels(sum); got[0] != tt.want {
			t.Errorf("seen in %q: got %q, want %q", tt.seen, got[0], tt.want)
		}
	}
}
