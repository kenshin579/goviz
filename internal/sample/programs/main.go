// Command programs runs one of the examples of the app and writes its trace to a file:
//
//	go run -trimpath ./internal/sample/programs pool internal/sample/traces/pool.trace
//
// make examples does this for all of them. Without -trimpath, the trace would have the
// paths of this computer in it. A change to an example is only seen after that, because
// the app shows its code with what was recorded.
package main

import (
	"fmt"
	"os"
	"runtime"
	"runtime/trace"
	"sync"
	"time"
)

// An example runs in a goroutine of its own. On few processors goroutines have to wait for
// one, which is part of what some of them show.
var examples = map[string]struct {
	run   func()
	procs int
}{
	"pool":     {pool, 2},
	"pipeline": {pipeline, 4},
	"sieve":    {primes, 2},
	"mutex":    {total, 4},
	"leak":     {search, 4},
	"cancel":   {collect, 4},
}

func main() {
	if len(os.Args) != 3 {
		fail("usage: programs <example> <file>")
	}
	example, ok := examples[os.Args[1]]
	if !ok {
		fail("no example called", os.Args[1])
	}
	f, err := os.Create(os.Args[2])
	if err != nil {
		fail(err)
	}
	runtime.GOMAXPROCS(example.procs)
	warmUp(example.procs)
	if err := trace.Start(f); err != nil {
		fail(err)
	}
	go example.run()
	time.Sleep(20 * time.Millisecond) // far longer than any of them takes
	trace.Stop()
	if err := f.Close(); err != nil {
		fail(err)
	}
}

// warmUp gets a thread going for every processor. That takes longer than an example does.
func warmUp(procs int) {
	var wg sync.WaitGroup
	for range procs {
		wg.Go(func() { work(5 * time.Millisecond) })
	}
	wg.Wait()
}

func fail(why ...any) {
	fmt.Fprintln(os.Stderr, why...)
	os.Exit(1)
}

// work keeps a processor busy, like a calculation would.
func work(d time.Duration) {
	for start := time.Now(); time.Since(start) < d; {
	}
}
