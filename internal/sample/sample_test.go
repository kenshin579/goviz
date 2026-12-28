package sample

import (
	"fmt"
	"io/fs"
	"maps"
	"path"
	"slices"
	"strings"
	"testing"

	"github.com/kenshin579/goviz/internal/model"
)

// stories is what the app says about the examples, and what there has to be to see in them.
// A recording in which something else happened, because the computer was busy, has to be
// made again.
var stories = map[string]struct {
	goroutines string // in the order they were started
	waits      string // for what somebody waited
	stuck      int    // goroutines that still wait at the end
	atLeast    int    // waits for what is named first
}{
	"pool":     {"pool, worker 1, worker 2, worker 3, produce, pool:18", "mutex mu, channel jobs, channel results, waitgroup wg", 0, 3},
	"pipeline": {"pipeline, generate, square, format", "channel numbers, channel squares, channel labels", 0, 6},
	"sieve": {
		"primes, count, filter 1, filter 2, filter 3, filter 4, filter 5",
		"channel numbers, channel out #1, channel out #2, channel out #3, channel out #4, channel out #5", 0, 6,
	},
	"mutex":  {"total, add 1, add 2, add 3, add 4", "mutex mu, waitgroup wg", 0, 8},
	"leak":   {"search, ask 1, ask 2, ask 3, ask 4, ask 5, ask 6, ask 7, ask 8, ask 9", "channel answers", 6, 9},
	"cancel": {"collect, send 1, send 2, send 3", "channel ctx.Done(), channel values, waitgroup wg", 0, 1},
}

func TestLoad(t *testing.T) {
	for name, story := range stories {
		t.Run(name, func(t *testing.T) {
			sum, err := Load(name)
			if err != nil {
				t.Fatal(err)
			}
			if len(sum.Runs) != 1 || sum.Runs[0].Name != name {
				t.Fatalf("runs %+v, want only the example", sum.Runs)
			}
			run := sum.Runs[0]
			if run.Start >= run.End || run.Start < sum.StartTime || run.End > sum.EndTime {
				t.Errorf("run from %d to %d in a trace from %d to %d", run.Start, run.End, sum.StartTime, sum.EndTime)
			}
			text, err := files.ReadFile("programs/" + name + ".go")
			if err != nil {
				t.Fatal(err)
			}
			if len(sum.Files) != 1 || sum.Files[0].Missing || sum.Files[0].Changed || sum.Files[0].Text != string(text) {
				t.Errorf("files %+v, want %s.go as it is", sum.Files, name)
			}

			labels := map[int64]string{}
			for _, g := range sum.Goroutines {
				labels[g.ID] = g.Label
				if g.Nth > 0 {
					labels[g.ID] += fmt.Sprint(" ", g.Nth)
				}
			}
			var goroutines []string
			state := map[int64]model.State{}
			for _, id := range run.Goroutines {
				goroutines = append(goroutines, labels[id])
				state[id] = ""
			}
			if got := strings.Join(goroutines, ", "); got != story.goroutines {
				t.Errorf("goroutines %s, want %s", got, story.goroutines)
			}

			waits := map[string]int{}
			for _, e := range sum.Events {
				if _, ok := state[e.GoID]; !ok || e.Time > run.End {
					continue
				}
				state[e.GoID] = e.State
				if e.Kind != model.EventBlock {
					continue
				}
				if e.Object == 0 || sum.Sites[e.Site].File != sum.Files[0].Path {
					t.Errorf("%s waits for something unknown at %+v: %+v", labels[e.GoID], sum.Sites[e.Site], e)
				}
				waits[string(sum.Objects[e.Object].Kind)+" "+sum.Objects[e.Object].Name]++
			}
			want := strings.Split(story.waits, ", ")
			if got := slices.Sorted(maps.Keys(waits)); !slices.Equal(got, slices.Sorted(slices.Values(want))) {
				t.Errorf("waits for %q, want %q", got, want)
			}
			if waits[want[0]] < story.atLeast {
				t.Errorf("%d waits for %s, want at least %d", waits[want[0]], want[0], story.atLeast)
			}
			// The filters of the sieve would go on forever, so there it is chance who waits.
			if stuck := count(state, model.StateBlocked); name != "sieve" && stuck != story.stuck {
				t.Errorf("%d goroutines still wait, want %d", stuck, story.stuck)
			}
		})
	}
}

func count(states map[int64]model.State, want model.State) int {
	n := 0
	for _, s := range states {
		if s == want {
			n++
		}
	}
	return n
}

// The recordings are public, and so must not say where they were made.
func TestRecordings(t *testing.T) {
	recorded, err := fs.Glob(files, "traces/*.trace")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, file := range recorded {
		names = append(names, strings.TrimSuffix(path.Base(file), ".trace"))
		b, err := files.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, home := range []string{"/Users/", "/home/", `:\`} {
			if strings.Contains(string(b), home) {
				t.Errorf("%s has a path with %s in it: record it with -trimpath", file, home)
			}
		}
	}
	if want := slices.Sorted(maps.Keys(stories)); !slices.Equal(names, want) {
		t.Errorf("recordings %q, want %q", names, want)
	}
}

func TestLoadUnknown(t *testing.T) {
	for _, name := range []string{"", "nothing", "../programs/pool"} {
		if _, err := Load(name); err == nil {
			t.Errorf("Load(%q) returned no error", name)
		}
	}
}
