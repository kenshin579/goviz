package sample

import (
	"slices"
	"testing"

	"github.com/kenshin579/goviz/internal/model"
)

func TestRecord(t *testing.T) {
	sum, err := Record()
	if err != nil {
		t.Fatal(err)
	}
	if len(sum.Runs) != 1 {
		t.Fatalf("%d runs, want only the sample", len(sum.Runs))
	}
	run := sum.Runs[0]
	if run.Start >= run.End || run.Start < sum.StartTime || run.End > sum.EndTime {
		t.Errorf("run from %d to %d in a trace from %d to %d", run.Start, run.End, sum.StartTime, sum.EndTime)
	}

	labels := map[int64]string{}
	for _, g := range sum.Goroutines {
		labels[g.ID] = g.Label
	}
	var got []string
	in := map[int64]bool{}
	for _, id := range run.Goroutines {
		got = append(got, labels[id])
		in[id] = true
	}
	if want := []string{"main", "produce", "consume", "work", "work", "work"}; !slices.Equal(got, want) {
		t.Errorf("goroutines %q, want %q", got, want)
	}

	if len(sum.Files) != 1 || sum.Files[0].Missing || sum.Files[0].Changed || sum.Files[0].Text != string(program) {
		t.Errorf("files %+v, want program.go as it is", sum.Files)
	}
	names := map[string]model.ObjectKind{}
	for _, e := range sum.Events {
		if !in[e.GoID] || e.Kind != model.EventBlock {
			continue
		}
		if e.Site == 0 {
			t.Errorf("no line for %+v", e)
		}
		if o := sum.Objects[e.Object]; o.Name != "" {
			names[o.Name] = o.Kind
		}
	}
	for name, kind := range map[string]model.ObjectKind{
		"numbers": model.ObjectChannel, "mu": model.ObjectMutex, "wg": model.ObjectWaitGroup,
	} {
		if names[name] != kind {
			t.Errorf("no %s called %s in %v", kind, name, names)
		}
	}
	for _, category := range []model.EdgeCategory{model.CategoryChannel, model.CategoryMutex} {
		if !slices.ContainsFunc(sum.Edges, func(e model.CausalEdge) bool { return e.Category == category && in[e.From] && in[e.To] }) {
			t.Errorf("no %s edge", category)
		}
	}
}
