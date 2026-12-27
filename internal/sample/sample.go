// Package sample records a small concurrent program, for those who have no trace yet.
package sample

import (
	"bytes"
	_ "embed"
	"path"
	"runtime"
	"runtime/trace"
	"slices"
	"strings"
	"sync"

	"github.com/kenshin579/goviz/internal/load"
	"github.com/kenshin579/goviz/internal/model"
)

// program is the code of main. The app runs where its source is not, so it brings along
// what it shows of it.
//
//go:embed program.go
var program []byte

// mu is held while recording: a process has only one tracer, and Wails may call in from
// several goroutines.
var mu sync.Mutex

// Record runs main and returns its trace.
func Record() (*model.TraceSummary, error) {
	mu.Lock()
	defer mu.Unlock()
	var buf bytes.Buffer
	if err := trace.Start(&buf); err != nil {
		return nil, err
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		main()
	}()
	<-done
	trace.Stop()

	_, file, _, _ := runtime.Caller(0) // as the trace has it
	sum, err := load.Trace(&buf, func(dir string) map[string][]byte {
		if dir != path.Dir(file) {
			return nil
		}
		return map[string][]byte{"program.go": program}
	}, "")
	if err != nil {
		return nil, err
	}
	only(sum)
	return sum, nil
}

// only leaves everything out of the run that is not the sample but the app around it.
func only(sum *model.TraceSummary) {
	run := model.Run{Name: "main", End: sum.EndTime}
	at := map[int64]*model.Goroutine{}
	for i := range sum.Goroutines {
		at[sum.Goroutines[i].ID] = &sum.Goroutines[i]
	}
	in := map[int64]bool{}
	for _, e := range sum.Events {
		first := len(run.Goroutines) == 0
		switch {
		case e.Kind == model.EventCreate && first && strings.HasSuffix(at[e.GoID].Name, "/sample.Record.func1"):
			run.Start = e.Time
			at[e.GoID].Label = "main"
		case e.Kind == model.EventCreate && in[e.By]:
		case e.Kind == model.EventEnd && !first && e.GoID == run.Goroutines[0]:
			run.End = e.Time
			continue
		default:
			continue
		}
		in[e.GoID] = true
		run.Goroutines = append(run.Goroutines, e.GoID)
	}
	sum.Runs = []model.Run{run}
	sum.Files = slices.DeleteFunc(sum.Files, func(f model.SourceFile) bool { return f.Missing })
}
