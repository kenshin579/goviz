package source

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
)

// ErrTooBig is returned for a folder with so much in it that it cannot be the one of a
// single project.
var ErrTooBig = errors.New("folder too big")

// maxEntries is how many files and folders Under looks at. The Go source tree has about
// 15,000.
var maxEntries = 200_000

// Under is read with the directories it does not have taken from below folder. This is for
// a trace from another machine, or from a program built with -trimpath: the paths in it
// are not on this computer, but the project is. stacks are the ones of the trace.
//
// What the files are called is not enough to go by, as every program has a main.go. A
// directory is only used when functions are at the lines where the trace has them.
func Under(folder string, stacks [][]model.Frame, read Reader) (Reader, error) {
	lost := map[string]map[string][]model.Frame{} // directory → file name → lines
	names := map[string]bool{}
	for file, lines := range linesByFile(stacks) {
		dir, name := path.Split(file)
		dir = path.Clean(dir)
		if _, ok := read(dir)[name]; ok {
			continue
		}
		if lost[dir] == nil {
			lost[dir] = map[string][]model.Frame{}
		}
		lost[dir][name] = lines
		names[name] = true
	}
	if len(lost) == 0 {
		return read, nil
	}
	places, err := search(folder, names)
	if err != nil {
		return nil, err
	}
	at := map[string]string{}
	outlines := map[string]outline{}
	for dir, files := range lost {
		if place := best(dir, files, places, outlines); place != "" {
			at[dir] = place
		}
	}
	return func(dir string) map[string][]byte {
		if place, ok := at[dir]; ok {
			return Disk(place)
		}
		return read(dir)
	}, nil
}

// search returns the directories below folder that have a file called one of names, with
// the ones they have.
func search(folder string, names map[string]bool) (map[string][]string, error) {
	folder, err := filepath.EvalSymlinks(folder) // or it would not go into it
	if err != nil {
		return nil, err
	}
	found := map[string][]string{}
	seen := 0
	err = filepath.WalkDir(folder, func(p string, d fs.DirEntry, err error) error {
		if seen++; seen > maxEntries {
			return ErrTooBig
		}
		switch {
		case err != nil: // not allowed to read it
			return nil
		case d.IsDir():
			if n := d.Name(); p != folder && (strings.HasPrefix(n, ".") || n == "node_modules" || n == "vendor") {
				return filepath.SkipDir
			}
		case names[d.Name()] && d.Type().IsRegular():
			found[filepath.Dir(p)] = append(found[filepath.Dir(p)], d.Name())
		}
		return nil
	})
	return found, err
}

// best returns the place that is dir of the trace, "" if none is or if several may be.
func best(dir string, files map[string][]model.Frame, places map[string][]string, outlines map[string]outline) string {
	type candidate struct {
		place     string
		good, end int
	}
	var all []candidate
	for _, place := range slices.Sorted(maps.Keys(places)) {
		c := candidate{place: place, end: sameEnd(dir, filepath.ToSlash(place))}
		for _, name := range places[place] {
			if files[name] == nil {
				continue
			}
			p := filepath.Join(place, name)
			o, ok := outlines[p]
			if !ok {
				text, err := os.ReadFile(p)
				if err != nil {
					continue
				}
				o = newOutline(text)
				outlines[p] = o
			}
			good, _ := o.match(files[name])
			c.good += good
		}
		if c.good > 0 {
			all = append(all, c)
		}
	}
	better := func(a, b candidate) int { // copies of a project agree in all lines
		if a.good != b.good {
			return b.good - a.good
		}
		return b.end - a.end
	}
	slices.SortStableFunc(all, better)
	if len(all) == 0 || len(all) > 1 && better(all[0], all[1]) == 0 {
		return ""
	}
	return all[0].place
}

// sameEnd counts the names two paths have in common at their ends.
func sameEnd(a, b string) int {
	as, bs := strings.Split(a, "/"), strings.Split(b, "/")
	n := 0
	for n < len(as) && n < len(bs) && as[len(as)-1-n] == bs[len(bs)-1-n] {
		n++
	}
	return n
}
