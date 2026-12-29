package update

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const (
	// sha is what the digest of a release file begins with.
	sha = "sha256:"
	// bundle is the app in the zip of a release.
	bundle = "GoViz.app"
)

// Replaceable returns where the running app is, such as /Applications/GoViz.app, or "" when it
// cannot be replaced there: it is not in a bundle, or the folder is not ours to write to.
func Replaceable() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	app := bundleOf(exe)
	if app == "" {
		return ""
	}
	try, err := os.MkdirTemp(filepath.Dir(app), hidden)
	if err != nil {
		return ""
	}
	os.Remove(try)
	return app
}

// hidden is the pattern for a folder next to the app.
const hidden = ".goviz-update-*"

// bundleOf returns the bundle that has the executable exe, or "".
func bundleOf(exe string) string {
	app, _, ok := strings.Cut(exe, ".app/Contents/MacOS/")
	// An app that was opened where the browser put it runs from a copy somewhere else, and
	// macOS does not say where the real one is.
	if !ok || strings.Contains(exe, "/AppTranslocation/") {
		return ""
	}
	return app + ".app"
}

// Install puts the release in place of the bundle app and calls start with it. When anything
// goes wrong, also in start, the old one is back where it was.
func (r *Release) Install(ctx context.Context, app string, start func(app string) error) error {
	zipped, err := r.download(ctx)
	if err != nil {
		return err
	}
	// Next to the app, so that it is on the same disk and only has to be renamed.
	dir, err := os.MkdirTemp(filepath.Dir(app), hidden)
	if err != nil {
		return err
	}
	if err := os.CopyFS(dir, zipped); err != nil {
		return errors.Join(err, os.RemoveAll(dir))
	}
	fresh, old := filepath.Join(dir, bundle), filepath.Join(dir, "old.app")
	if err := os.Rename(app, old); err != nil {
		return errors.Join(err, os.RemoveAll(dir))
	}
	err = os.Rename(fresh, app)
	if err == nil {
		if err = start(app); err == nil {
			// Nobody misses what is left of the old one, should this fail.
			os.RemoveAll(dir)
			return nil
		}
		err = errors.Join(err, os.Rename(app, fresh))
	}
	if back := os.Rename(old, app); back != nil {
		// Then dir has the only app there is.
		return errors.Join(err, back)
	}
	return errors.Join(err, os.RemoveAll(dir))
}

// download gets the zip with the app and checks that it is the one GitHub knows.
func (r *Release) download(ctx context.Context) (*zip.Reader, error) {
	a, ok := r.app()
	if !ok {
		return nil, fmt.Errorf("%s has no app for this computer", r.Version)
	}
	resp, err := get(ctx, a.URL, "application/octet-stream")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, a.Size))
	if err != nil {
		return nil, err
	}
	if got := fmt.Sprintf("%s%x", sha, sha256.Sum256(data)); got != a.Digest {
		return nil, fmt.Errorf("%s: %s instead of %s", a.Name, got, a.Digest)
	}
	return zip.NewReader(bytes.NewReader(data), int64(len(data)))
}
