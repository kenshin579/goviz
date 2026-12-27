package source

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/kenshin579/goviz/internal/model"
)

// write makes files below a new folder and returns it.
func write(t *testing.T, files map[string]string) string {
	t.Helper()
	root := t.TempDir()
	for name, text := range files {
		p := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

func TestDiskReadsOnlyLocalGoFiles(t *testing.T) {
	dir := write(t, map[string]string{"a.go": "package a", "a.txt": "text", "dir.go/b.go": "package b"})
	if files := Disk(dir); len(files) != 1 || string(files["a.go"]) != "package a" {
		t.Errorf("got %q", files)
	}
	t.Chdir(dir)
	for _, bad := range []string{".", "", "/no/such/dir", "/" + dir, `\\host\share`} {
		if files := Disk(bad); files != nil {
			t.Errorf("Disk(%q) read %q", bad, files)
		}
	}
}

func TestOnce(t *testing.T) {
	calls := map[string]int{}
	read := Once(func(dir string) map[string][]byte {
		calls[dir]++
		if dir == "none" {
			return nil
		}
		return map[string][]byte{"a.go": []byte(dir)}
	})
	for range 2 {
		if read("none") != nil || string(read("a")["a.go"]) != "a" || string(read("b")["a.go"]) != "b" {
			t.Fatal("wrong files")
		}
	}
	if !maps.Equal(calls, map[string]int{"none": 1, "a": 1, "b": 1}) {
		t.Errorf("calls %v", calls)
	}
}

const pool = `package pool

type Pool[T any] struct{}

func (p *Pool[T]) Run() {
	go func() {
		println(1)
	}()
}

var hook = func() {
	println(2)
}
`

// own is a line of the program in a stack.
func own(fn, file string, line int) model.Frame {
	return model.Frame{Func: fn, File: file, Line: line, Own: true}
}

func TestFill(t *testing.T) {
	const f = "/src/pool/pool.go"
	for _, tt := range []struct {
		name  string
		frame model.Frame
		text  string // "" for no file
		want  model.SourceFile
	}{
		{"same", own("example.com/pool.(*Pool[...]).Run", f, 6), pool, model.SourceFile{Text: pool}},
		{"literal", own("example.com/pool.(*Pool[...]).Run.func1", f, 7), pool, model.SourceFile{Text: pool}},
		{"literal of the package", own("example.com/pool.init.func1", f, 12), pool, model.SourceFile{Text: pool}},
		{"moved", own("example.com/pool.(*Pool[...]).Run", f, 12), pool, model.SourceFile{Text: pool, Changed: true}},
		{"past the end", own("example.com/pool.(*Pool[...]).Run", f, 99), pool, model.SourceFile{Text: pool, Changed: true}},
		{"function gone", own("example.com/pool.Do", f, 6), pool, model.SourceFile{Text: pool, Changed: true}},
		{"does not parse", own("example.com/pool.(*Pool[...]).Run", f, 6), "package", model.SourceFile{Text: "package", Changed: true}},
		{"no file", own("example.com/pool.(*Pool[...]).Run", f, 6), "", model.SourceFile{Missing: true}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			sum := &model.TraceSummary{Stacks: [][]model.Frame{nil, {tt.frame}}, Sites: []model.Frame{{}, tt.frame, tt.frame}}
			Fill(sum, func(dir string) map[string][]byte {
				if dir != "/src/pool" || tt.text == "" {
					return nil
				}
				return map[string][]byte{"pool.go": []byte(tt.text)}
			})
			tt.want.Path = f
			if !slices.Equal(sum.Files, []model.SourceFile{tt.want}) {
				t.Errorf("got %+v, want %+v", sum.Files, tt.want)
			}
		})
	}

	// One line that is off is enough.
	good, bad := own("example.com/pool.(*Pool[...]).Run", f, 6), own("example.com/pool.Do", f, 7)
	sum := &model.TraceSummary{Stacks: [][]model.Frame{nil, {good}, {bad}}, Sites: []model.Frame{{}, good, bad}}
	Fill(sum, func(string) map[string][]byte { return map[string][]byte{"pool.go": []byte(pool)} })
	if !sum.Files[0].Changed {
		t.Error("not changed, though only one of two lines fits")
	}

	sum = &model.TraceSummary{Sites: []model.Frame{{}}}
	Fill(sum, Disk)
	if sum.Files == nil || len(sum.Files) != 0 { // null would break the views
		t.Errorf("got %#v for a trace without code", sum.Files)
	}
}

func TestIn(t *testing.T) {
	for _, tt := range []struct {
		fn, decl, rest string
		ok             bool
	}{
		{"main.run", "run", "", true},
		{"main.run.func1.2", "run", ".func1.2", true},
		{"example.com/app/pool.(*Pool).Run-fm", "Run", "-fm", true},
		{"main.collect[...]", "collect", "[...]", true},
		{"example.com/run.start", "run", "", false}, // a package
		{"main.runAll", "run", "", false},
		{"main.rerun", "run", "", false},
		{"main.runAll.run", "run", "", true},
	} {
		if rest, ok := In(tt.fn, tt.decl); rest != tt.rest || ok != tt.ok {
			t.Errorf("In(%q, %q) = %q, %v", tt.fn, tt.decl, rest, ok)
		}
	}
}

// stacks are the ones of a program with two packages, built in dir on another machine.
func stacks(dir string) [][]model.Frame {
	return [][]model.Frame{nil,
		{{Func: "runtime.gopark", File: "/usr/go/src/runtime/proc.go", Line: 460}, own("main.main", dir+"/main.go", 5)},
		{own("main.main", dir+"/main.go", 7)},
		{own("example.com/app/pool.(*Pool[...]).Run", dir+"/pool/pool.go", 6)},
	}
}

const mainFile = "package main\n\nfunc main() {\n\tprintln(1)\n\tprintln(2)\n\tprintln(3)\n\tprintln(4)\n}\n"

func TestUnder(t *testing.T) {
	const built = "/home/ci/app"
	other := strings.Replace(mainFile, "\n\n", "\n\nfunc other() {}\n\n\n\n\n\n", 1) // main is elsewhere
	shorter := strings.Replace(mainFile, "\tprintln(3)\n\tprintln(4)\n", "", 1)      // only one line fits
	for _, tt := range []struct {
		name       string
		files      map[string]string
		main, pool string // the files they come from, "" for none
	}{
		{"as it was", map[string]string{"main.go": mainFile, "pool/pool.go": pool}, "main.go", "pool/pool.go"},
		{"deeper", map[string]string{"code/app/main.go": mainFile, "code/app/pool/pool.go": pool}, "code/app/main.go", "code/app/pool/pool.go"},
		{"other names", map[string]string{"cmd/x/main.go": mainFile, "internal/p/pool.go": pool}, "cmd/x/main.go", "internal/p/pool.go"},
		{"several main.go", map[string]string{"a/main.go": other, "b/main.go": mainFile, "c/main.go": other}, "b/main.go", ""},
		{"copies", map[string]string{"old/main.go": mainFile, "app/main.go": mainFile}, "app/main.go", ""},
		{"what fits better", map[string]string{"new/main.go": mainFile, "app/main.go": shorter}, "new/main.go", ""},
		{"copies that cannot be told apart", map[string]string{"old/main.go": mainFile, "new/main.go": mainFile}, "", ""},
		{"changed", map[string]string{"main.go": other, "pool/pool.go": pool}, "", "pool/pool.go"},
		{"only one and changed", map[string]string{"main.go": other}, "", ""},
		{"dependencies and hidden folders", map[string]string{"vendor/a/main.go": mainFile, ".git/main.go": mainFile, "web/node_modules/a/main.go": mainFile}, "", ""},
		{"nothing", map[string]string{"readme.md": "text"}, "", ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			// The names are unique, so that the text tells which file was read.
			files := map[string]string{}
			for name, text := range tt.files {
				files[name] = text + "// " + name
			}
			read, err := Under(write(t, files), stacks(built), Disk)
			if err != nil {
				t.Fatal(err)
			}
			for _, w := range []struct{ dir, name, from string }{{built, "main.go", tt.main}, {built + "/pool", "pool.go", tt.pool}} {
				if got := string(read(w.dir)[w.name]); got != files[w.from] {
					t.Errorf("%s/%s is %q, want %q", w.dir, w.name, got, files[w.from])
				}
			}
		})
	}
}

// What is where the trace says is not looked for.
func TestUnderKeepsWhatIsThere(t *testing.T) {
	built := write(t, map[string]string{"main.go": mainFile + "// built"})
	folder := write(t, map[string]string{"main.go": mainFile + "// copy", "pool/pool.go": pool})
	read, err := Under(folder, stacks(built), Disk)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(read(built)["main.go"]); !strings.HasSuffix(got, "// built") {
		t.Errorf("main.go is %q", got)
	}
	if read(built + "/pool")["pool.go"] == nil {
		t.Error("no pool.go")
	}
	if _, err := Under("/no/such/folder", stacks(built)[:3], Disk); err != nil {
		t.Errorf("looked in the folder with nothing to look for: %v", err)
	}
}

func TestUnderFollowsALinkToTheFolder(t *testing.T) {
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(write(t, map[string]string{"main.go": mainFile}), link); err != nil {
		t.Skip(err)
	}
	read, err := Under(link, stacks("/home/ci/app"), Disk)
	if err != nil {
		t.Fatal(err)
	}
	if read("/home/ci/app")["main.go"] == nil {
		t.Error("no main.go")
	}
}

func TestUnderGivesUp(t *testing.T) {
	if _, err := Under("/no/such/folder", stacks("/home/ci/app"), Disk); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("got %v for a folder that is not there", err)
	}
	defer func(n int) { maxEntries = n }(maxEntries)
	maxEntries = 3
	folder := write(t, map[string]string{"a": "", "b": "", "c": "", "main.go": mainFile})
	if _, err := Under(folder, stacks("/home/ci/app"), Disk); !errors.Is(err, ErrTooBig) {
		t.Errorf("got %v for a folder with too much in it", err)
	}
}
