package load_test

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/kenshin579/goviz/internal/load"
	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/source"
)

// project copies the traced program to a folder of its own.
func project(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir()) // as the go command writes it in the binary
	if err != nil {
		t.Fatal(err)
	}
	dir = filepath.Join(dir, "app")
	if err := os.CopyFS(dir, os.DirFS("testdata/app")); err != nil {
		t.Fatal(err)
	}
	return dir
}

// goRun runs the go command in dir. TRACE in args is the trace, which it returns.
func goRun(t *testing.T, dir string, args ...string) []byte {
	t.Helper()
	out := filepath.Join(t.TempDir(), "trace.out")
	for i, a := range args {
		args[i] = strings.ReplaceAll(a, "TRACE", out)
	}
	cmd := exec.Command("go", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GOWORK=off", "GOFLAGS=")
	if msg, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("go %v: %v\n%s", args, err, msg)
	}
	b, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func read(t *testing.T, traced []byte, folder string) *model.TraceSummary {
	t.Helper()
	sum, err := load.Trace(bytes.NewReader(traced), source.Disk, folder)
	if err != nil {
		t.Fatal(err)
	}
	return sum
}

// list writes every run with the names of its goroutines on a line.
func list(sum *model.TraceSummary) []string {
	names := map[int64]string{}
	for _, g := range sum.Goroutines {
		names[g.ID] = g.Label
		if g.Nth > 0 {
			names[g.ID] += fmt.Sprint(" ", g.Nth)
		}
	}
	var lines []string
	for _, r := range sum.Runs {
		var gs []string
		for _, id := range r.Goroutines {
			gs = append(gs, names[id])
		}
		lines = append(lines, r.Name+": "+strings.Join(gs, ", "))
	}
	return lines
}

func want(t *testing.T, sum *model.TraceSummary, lines ...string) {
	t.Helper()
	if got := list(sum); !slices.Equal(got, lines) {
		t.Errorf("got\n  %s\nwant\n  %s", strings.Join(got, "\n  "), strings.Join(lines, "\n  "))
	}
	for _, r := range sum.Runs {
		if r.Start < sum.StartTime || r.Start >= r.End || r.End > sum.EndTime {
			t.Errorf("%s from %d to %d, but the trace is from %d to %d", r.Name, r.Start, r.End, sum.StartTime, sum.EndTime)
		}
	}
}

// files returns the state of every file by its name.
func files(sum *model.TraceSummary) map[string]string {
	states := map[string]string{}
	for _, f := range sum.Files {
		state := "ok"
		switch {
		case f.Missing && f.Changed, f.Missing == (f.Text != ""):
			state = "contradicts itself"
		case f.Missing:
			state = "missing"
		case f.Changed:
			state = "changed"
		}
		states[filepath.Base(f.Path)] = state
	}
	return states
}

func wantFiles(t *testing.T, sum *model.TraceSummary, states ...string) {
	t.Helper()
	var got []string
	for name, state := range files(sum) {
		got = append(got, name+" "+state)
	}
	slices.Sort(got)
	if !slices.Equal(got, states) {
		t.Errorf("files %q, want %q", got, states)
	}
}

const program = "main: main, feed, p.work 1, p.work 2, p.work 3, tick, run:36"

func TestProgram(t *testing.T) {
	t.Parallel()
	dir := project(t)
	traced := goRun(t, dir, "run", ".", "TRACE")
	sum := read(t, traced, "")
	want(t, sum, program)
	wantFiles(t, sum, "main.go ok", "pool.go ok")

	t.Run("with another version of the source", func(t *testing.T) {
		name := filepath.Join(dir, "pool", "pool.go")
		text, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		text = bytes.Replace(text, []byte("import ("), []byte(strings.Repeat("// More.\n", 30)+"import ("), 1)
		if err := os.WriteFile(name, text, 0o600); err != nil {
			t.Fatal(err)
		}
		wantFiles(t, read(t, traced, ""), "main.go ok", "pool.go changed")

		if err := os.Remove(name); err != nil {
			t.Fatal(err)
		}
		wantFiles(t, read(t, traced, ""), "main.go ok", "pool.go missing")
	})
}

func TestSourceFromAFolder(t *testing.T) {
	t.Parallel()
	dir := project(t)
	traced := goRun(t, dir, "run", "-trimpath", ".", "TRACE")

	sum := read(t, traced, "")
	want(t, sum, "main: main, feed, Pool.work 1, Pool.work 2, Pool.work 3, run:35, run:36")
	wantFiles(t, sum, "main.go missing", "pool.go missing")

	for name, folder := range map[string]string{"the project": dir, "one above it": filepath.Dir(dir)} {
		t.Run(name, func(t *testing.T) {
			sum := read(t, traced, folder)
			want(t, sum, program)
			wantFiles(t, sum, "main.go ok", "pool.go ok")
			if !slices.ContainsFunc(sum.Objects, func(o model.SyncObject) bool { return o.Name == "jobs" }) {
				t.Errorf("no channel called jobs in %+v", sum.Objects)
			}
		})
	}
	t.Run("a part of it", func(t *testing.T) {
		wantFiles(t, read(t, traced, filepath.Join(dir, "pool")), "main.go missing", "pool.go ok")
	})
	t.Run("another project", func(t *testing.T) {
		wantFiles(t, read(t, traced, "."), "main.go missing", "pool.go missing")
	})
	t.Run("no such folder", func(t *testing.T) {
		if _, err := load.Trace(bytes.NewReader(traced), source.Disk, filepath.Join(dir, "no")); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("got %v", err)
		}
	})
}

func TestTests(t *testing.T) {
	t.Parallel()
	dir := project(t)
	sum := read(t, goRun(t, dir, "test", "-trace", "TRACE", "-o", "TRACE.test", "./pool"), "")
	want(t, sum,
		"TestRun: TestRun, func:10, p.work 1, p.work 2",
		"TestCases: TestCases, func:20 1, Later 1, func:20 2, Later 2, last, Later 3",
		"TestParallelA: TestParallelA, Later",
		"TestParallelB: TestParallelB, Later",
	)
	// Parallel tests wait for the others, and then they run at the same time.
	if a, b := sum.Runs[2], sum.Runs[3]; a.End <= b.Start || b.End <= a.Start {
		t.Errorf("parallel tests from %d to %d and from %d to %d", a.Start, a.End, b.Start, b.End)
	}
	// The others run one after another. A goroutine is not gone yet when it says that it is
	// done, so a test may end just after the next one began, but not after that one slept.
	if a, b := sum.Runs[0], sum.Runs[1]; a.Start >= b.Start || a.End >= b.End {
		t.Errorf("the first test from %d to %d and the second from %d to %d", a.Start, a.End, b.Start, b.End)
	}
}

func TestTestRunTwice(t *testing.T) {
	t.Parallel()
	dir := project(t)
	want(t, read(t, goRun(t, dir, "test", "-count=2", "-run=TestRun", "-trace", "TRACE", "-o", "TRACE.test", "./pool"), ""),
		"TestRun #1: TestRun, func:10, p.work 1, p.work 2",
		"TestRun #2: TestRun, func:10, p.work 1, p.work 2",
	)
}

func TestTestMainWithAGoroutine(t *testing.T) {
	t.Parallel()
	dir := project(t)
	want(t, read(t, goRun(t, dir, "test", "-trace", "TRACE", "-o", "TRACE.test", "./setup"), ""),
		"TestOne: TestOne",
		"TestMain: TestMain, serve",
	)
}

func TestNotATrace(t *testing.T) {
	if _, err := load.Trace(strings.NewReader("no trace"), source.Disk, ""); err == nil {
		t.Error("no error")
	}
}
