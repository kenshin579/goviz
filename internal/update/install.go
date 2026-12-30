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

// hidden is the pattern for a folder next to the app.
const hidden = ".goviz-update-*"

// Installed returns where the running app is, such as /Applications/GoViz.app, or "" when that
// is not known. It does not say whether the app can be replaced there: trying that in a folder
// like Downloads can make macOS ask for permission, so it has to wait until somebody wants it.
func Installed() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	return bundleOf(exe)
}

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
// goes wrong, also in start, the old one is back where it was. While it downloads, which takes
// nearly all of the time, it calls progress with every percent that is there.
func (r *Release) Install(ctx context.Context, app string, progress func(percent int), start func(app string) error) error {
	zipped, err := r.download(ctx, progress)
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
func (r *Release) download(ctx context.Context, progress func(percent int)) (*zip.Reader, error) {
	a, ok := r.app()
	if !ok {
		return nil, fmt.Errorf("%s has no app for this computer", r.Version)
	}
	resp, err := get(ctx, a.URL, "application/octet-stream")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(&counter{from: io.LimitReader(resp.Body, a.Size), size: a.Size, progress: progress})
	if err != nil {
		return nil, err
	}
	if got := fmt.Sprintf("%s%x", sha, sha256.Sum256(data)); got != a.Digest {
		return nil, fmt.Errorf("%s: %s instead of %s", a.Name, got, a.Digest)
	}
	return zip.NewReader(bytes.NewReader(data), int64(len(data)))
}

// counter calls progress while it reads up to size bytes, but only once for every percent:
// there are many more reads than anybody could see.
type counter struct {
	from       io.Reader
	size, read int64
	next       int // the lowest percent that progress was not called with
	progress   func(percent int)
}

func (c *counter) Read(p []byte) (int, error) {
	n, err := c.from.Read(p)
	if n > 0 {
		c.read += int64(n)
		if percent := int(c.read * 100 / c.size); percent >= c.next {
			c.next = percent + 1
			c.progress(percent)
		}
	}
	return n, err
}
