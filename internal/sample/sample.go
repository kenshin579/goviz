// Package sample has recordings of small concurrent programs, for those who have no trace
// yet. They were recorded once, by make examples: that way everyone sees the same, and the
// goroutines that never end are not in the app.
package sample

import (
	"bytes"
	"embed"
	"fmt"
	"io/fs"
	"path"
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/load"
	"github.com/kenshin579/goviz/internal/model"
)

// The app runs where its source is not, so it brings along what it shows of it.
//
//go:embed programs/*.go traces/*.trace
var files embed.FS

// Load returns the trace of an example: the name of a file in traces.
func Load(name string) (*model.TraceSummary, error) {
	recorded, err := files.ReadFile("traces/" + name + ".trace")
	if err != nil {
		return nil, err
	}
	sum, err := load.Trace(bytes.NewReader(recorded), source, "")
	if err != nil {
		return nil, err
	}
	return sum, only(sum, name)
}

// source is where the examples were built, see source.Reader.
func source(dir string) map[string][]byte {
	if !strings.HasSuffix(dir, "internal/sample/programs") {
		return nil
	}
	found := map[string][]byte{}
	names, _ := fs.Glob(files, "programs/*.go") // the pattern is fine
	for _, name := range names {
		found[path.Base(name)], _ = files.ReadFile(name)
	}
	return found
}

// only leaves everything out that is not the example but the program that recorded it.
func only(sum *model.TraceSummary, name string) error {
	own := map[int64]bool{} // goroutines that run a function of the program
	for _, g := range sum.Goroutines {
		own[g.ID] = strings.HasPrefix(g.Name, "main.")
	}
	run := model.Run{Name: name, End: sum.EndTime}
	in := map[int64]bool{}
	for _, e := range sum.Events {
		first := len(in) == 0
		switch {
		case e.Kind == model.EventCreate && first && own[e.GoID]:
			run.Start = e.Time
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
	if len(in) == 0 {
		return fmt.Errorf("no %s in its own trace", name)
	}
	sum.Runs = []model.Run{run}
	sum.Files = slices.DeleteFunc(sum.Files, func(f model.SourceFile) bool { return path.Base(f.Path) != name+".go" })
	return nil
}
