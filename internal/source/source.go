// Package source finds the code of a traced program on this computer.
package source

import (
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/kenshin579/goviz/internal/model"
)

// Reader returns the Go files of a directory by file name, nil if there are none. The
// directory is given as the trace has it.
type Reader func(dir string) map[string][]byte

// Disk is the Reader that looks where the trace says. A trace can come from anyone, so
// it only reads Go files and never goes to a network path.
func Disk(dir string) map[string][]byte {
	if !filepath.IsAbs(dir) || strings.HasPrefix(dir, "//") || strings.HasPrefix(dir, `\\`) {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil // built elsewhere, moved or deleted
	}
	files := map[string][]byte{}
	for _, e := range entries {
		if !e.Type().IsRegular() || path.Ext(e.Name()) != ".go" {
			continue
		}
		if b, err := os.ReadFile(filepath.Join(dir, e.Name())); err == nil {
			files[e.Name()] = b
		}
	}
	return files
}

// Once is read with every directory read only once.
func Once(read Reader) Reader {
	seen := map[string]map[string][]byte{}
	return func(dir string) map[string][]byte {
		files, ok := seen[dir]
		if !ok {
			files = read(dir)
			seen[dir] = files
		}
		return files
	}
}

// Fill lists in sum.Files the files that sum.Sites are in, in the order of Sites.
func Fill(sum *model.TraceSummary, read Reader) {
	lines := linesByFile(sum.Stacks)
	seen := map[string]bool{"": true}
	sum.Files = []model.SourceFile{}
	for _, s := range sum.Sites {
		if seen[s.File] {
			continue
		}
		seen[s.File] = true
		f := model.SourceFile{Path: s.File}
		if text, ok := read(path.Dir(s.File))[path.Base(s.File)]; ok {
			f.Text = string(text)
			good, all := newOutline(text).match(lines[s.File])
			f.Changed = good < all
		} else {
			f.Missing = true
		}
		sum.Files = append(sum.Files, f)
	}
}

// linesByFile collects the lines of the program's own code in stacks, each once.
func linesByFile(stacks [][]model.Frame) map[string][]model.Frame {
	files := map[string][]model.Frame{}
	seen := map[model.Frame]bool{}
	for _, frames := range stacks {
		for _, f := range frames {
			if f.Own && !seen[f] {
				seen[f] = true
				files[f.File] = append(files[f.File], f)
			}
		}
	}
	return files
}
