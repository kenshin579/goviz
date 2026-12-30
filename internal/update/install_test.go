package update

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

const exe = "Contents/MacOS/GoViz"

// zipOf makes a zip like the release workflow does: with folders, and one file to execute.
func zipOf(t *testing.T, bundle, version string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, f := range []struct {
		name string
		mode fs.FileMode
		text string
	}{
		{"", fs.ModeDir | 0o755, ""},
		{"Contents/", fs.ModeDir | 0o755, ""},
		{"Contents/Info.plist", 0o644, version},
		{"Contents/MacOS/", fs.ModeDir | 0o755, ""},
		{exe, 0o755, "run " + version},
	} {
		h := &zip.FileHeader{Name: bundle + "/" + f.name, Method: zip.Deflate}
		h.SetMode(f.mode)
		out, err := w.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := out.Write([]byte(f.text)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// serve answers like GitHub does for a release v0.5.0 with zipped in it. change can break the
// file that is described there.
func serve(t *testing.T, zipped []byte, change func(*asset)) *Release {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /app.zip", func(w http.ResponseWriter, _ *http.Request) { w.Write(zipped) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	a := asset{
		Name:   fmt.Sprintf("GoViz-v0.5.0-%s-%s.zip", runtime.GOOS, runtime.GOARCH),
		Size:   int64(len(zipped)),
		URL:    srv.URL + "/app.zip",
		Digest: fmt.Sprintf("sha256:%x", sha256.Sum256(zipped)),
	}
	if change != nil {
		change(&a)
	}
	body, err := json.Marshal(Release{"v0.5.0", []asset{{Name: "notes.txt"}, a}})
	if err != nil {
		t.Fatal(err)
	}
	mux.HandleFunc("GET /latest", func(w http.ResponseWriter, _ *http.Request) { w.Write(body) })
	r, err := newer(t.Context(), srv.URL+"/latest", "v0.4.0")
	if err != nil || r == nil {
		t.Fatalf("got %v and error %v", r, err)
	}
	return r
}

// installed makes a folder with version v0.4.0 of the app and something else in it.
func installed(t *testing.T) (folder, app string) {
	t.Helper()
	folder = t.TempDir()
	// People rename apps.
	app = filepath.Join(folder, "My GoViz.app")
	if err := os.MkdirAll(filepath.Join(app, "Contents/MacOS"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{"Contents/Info.plist": "v0.4.0", exe: "run v0.4.0", "Contents/gone.txt": "only in the old one"} {
		if err := os.WriteFile(filepath.Join(app, name), []byte(text), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(folder, "Other.app"), []byte("not ours"), 0o644); err != nil {
		t.Fatal(err)
	}
	return folder, app
}

// filesIn returns what all files below dir say.
func filesIn(t *testing.T, dir string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		text, err := os.ReadFile(path)
		name, _ := filepath.Rel(dir, path)
		files[filepath.ToSlash(name)] = string(text)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func TestInstall(t *testing.T) {
	folder, app := installed(t)
	r := serve(t, zipOf(t, "GoViz.app", "v0.5.0"), nil)
	if !r.Installable() {
		t.Fatal("not installable")
	}
	var started string
	err := r.Install(t.Context(), app, unseen, func(app string) error {
		started = app + " " + filesIn(t, app)[exe]
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if want := app + " run v0.5.0"; started != want {
		t.Errorf("started %q, want %q", started, want)
	}
	want := map[string]string{"My GoViz.app/Contents/Info.plist": "v0.5.0", "My GoViz.app/" + exe: "run v0.5.0", "Other.app": "not ours"}
	if got := filesIn(t, folder); !maps.Equal(got, want) {
		t.Errorf("files after it: %v, want %v", got, want)
	}
	if left, _ := filepath.Glob(filepath.Join(folder, hidden)); len(left) > 0 {
		t.Errorf("left behind: %v", left)
	}
	if info, err := os.Stat(filepath.Join(app, exe)); err != nil || info.Mode()&0o111 == 0 {
		t.Errorf("cannot be executed: %v, error %v", info.Mode(), err)
	}
}

// unseen is for tests that are not about the progress.
func unseen(int) {}

func TestProgress(t *testing.T) {
	data := bytes.Repeat([]byte("0123456789"), 1234)
	for _, piece := range []int{1, 7, 123, 124, 5000, len(data)} {
		var said []int
		c := &counter{
			from:     &pieces{data, piece},
			size:     int64(len(data)),
			progress: func(percent int) { said = append(said, percent) },
		}
		var got bytes.Buffer
		// Only an io.Writer and an io.Reader, or it would choose its own pieces.
		_, err := io.CopyBuffer(struct{ io.Writer }{&got}, struct{ io.Reader }{c}, make([]byte, len(data)))
		if err != nil || !bytes.Equal(got.Bytes(), data) {
			t.Fatalf("pieces of %d: %d bytes and error %v", piece, got.Len(), err)
		}
		if !slices.IsSorted(said) || len(slices.Compact(slices.Clone(said))) != len(said) {
			t.Errorf("pieces of %d: not every percent once and in order: %v", piece, said)
		}
		if first := piece * 100 / len(data); said[0] != first || said[len(said)-1] != 100 {
			t.Errorf("pieces of %d: from %d to %d, want from %d to 100", piece, said[0], said[len(said)-1], first)
		}
	}
}

// pieces is a reader that returns at most size bytes at once, and io.EOF with the last ones, as
// an HTTP body can.
type pieces struct {
	left []byte
	size int
}

func (p *pieces) Read(b []byte) (int, error) {
	n := copy(b[:min(len(b), p.size)], p.left)
	p.left = p.left[n:]
	if len(p.left) == 0 {
		return n, io.EOF
	}
	return n, nil
}

// The download says how far it is, and nothing comes after it: then the app is replaced.
func TestInstallSaysHowFarItIs(t *testing.T) {
	_, app := installed(t)
	var said []int
	err := serve(t, zipOf(t, "GoViz.app", "v0.5.0"), nil).Install(t.Context(), app, func(percent int) { said = append(said, percent) }, func(string) error {
		if len(said) == 0 || said[len(said)-1] != 100 {
			t.Errorf("started after %v percent", said)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	// Nothing was there to count.
	said = nil
	err = serve(t, zipOf(t, "GoViz.app", "v0.5.0"), func(a *asset) { a.Size = 0 }).Install(t.Context(), app, func(percent int) { said = append(said, percent) }, nil)
	if err == nil || len(said) > 0 {
		t.Errorf("an empty file: %v percent, error %v", said, err)
	}
}

// Whatever goes wrong, the app is as it was.
func TestInstallFails(t *testing.T) {
	good := zipOf(t, "GoViz.app", "v0.5.0")
	never := func(string) error { t.Error("started"); return nil }
	for _, tc := range []struct {
		name   string
		zipped []byte
		change func(*asset)
		start  func(string) error
		says   string
	}{
		{"another file than GitHub knows", good, func(a *asset) { a.Digest = "sha256:" + strings.Repeat("0", 64) }, never, "instead of"},
		{"a part of the file", good, func(a *asset) { a.Size-- }, never, "instead of"},
		{"the file is gone", good, func(a *asset) { a.URL += "x" }, never, "404"},
		{"no zip", []byte("<html>"), nil, never, "zip"},
		{"another app in the zip", zipOf(t, "Else.app", "v0.5.0"), nil, never, "no such file"},
		{"the new one does not start", good, nil, func(string) error { return errors.New("needs a newer macOS") }, "needs a newer macOS"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			folder, app := installed(t)
			before := filesIn(t, folder)
			err := serve(t, tc.zipped, tc.change).Install(t.Context(), app, unseen, tc.start)
			if err == nil || !strings.Contains(err.Error(), tc.says) {
				t.Errorf("error %v, want one that says %q", err, tc.says)
			}
			if got := filesIn(t, folder); !maps.Equal(got, before) {
				t.Errorf("files after it: %v, want %v", got, before)
			}
			if left, _ := filepath.Glob(filepath.Join(folder, hidden)); len(left) > 0 {
				t.Errorf("left behind: %v", left)
			}
		})
	}
}

func TestInstallWhereOneMayNotWrite(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root may write everywhere")
	}
	folder, app := installed(t)
	before := filesIn(t, folder)
	if err := os.Chmod(folder, 0o555); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(folder, 0o755)
	err := serve(t, zipOf(t, "GoViz.app", "v0.5.0"), nil).Install(t.Context(), app, unseen, nil)
	if !errors.Is(err, fs.ErrPermission) || !maps.Equal(filesIn(t, folder), before) {
		t.Errorf("installed, error %v", err)
	}
}

func TestInstallable(t *testing.T) {
	zipped := zipOf(t, "GoViz.app", "v0.5.0")
	for name, change := range map[string]func(*asset){
		"for another computer":       func(a *asset) { a.Name = "GoViz-v0.5.0-plan9-mips.zip" },
		"GitHub does not know a sum": func(a *asset) { a.Digest = "" },
	} {
		r := serve(t, zipped, change)
		if r.Installable() {
			t.Errorf("%s: installable", name)
		}
		folder, app := installed(t)
		before := filesIn(t, folder)
		if err := r.Install(t.Context(), app, unseen, nil); err == nil || !maps.Equal(filesIn(t, folder), before) {
			t.Errorf("%s: installed, error %v", name, err)
		}
	}
}

func TestBundleOf(t *testing.T) {
	for exe, want := range map[string]string{
		"/Applications/GoViz.app/Contents/MacOS/GoViz":                                    "/Applications/GoViz.app",
		"/Users/me/My Apps/GoViz 2.app/Contents/MacOS/GoViz":                              "/Users/me/My Apps/GoViz 2.app",
		"/private/var/folders/x/T/AppTranslocation/0A1B/d/GoViz.app/Contents/MacOS/GoViz": "",
		"/Users/me/goviz/goviz":                                                           "",
	} {
		if got := bundleOf(exe); got != want {
			t.Errorf("%s: %q, want %q", exe, got, want)
		}
	}
	// The test itself is no app.
	if got := Installed(); got != "" {
		t.Errorf("installed: %q", got)
	}
}
