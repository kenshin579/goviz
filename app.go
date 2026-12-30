package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"github.com/kenshin579/goviz/internal/load"
	"github.com/kenshin579/goviz/internal/model"
	"github.com/kenshin579/goviz/internal/sample"
	"github.com/kenshin579/goviz/internal/source"
	"github.com/kenshin579/goviz/internal/update"
)

// App is the Wails-bound application backend.
type App struct {
	ctx context.Context
}

// NewApp creates a new App application struct.
func NewApp() *App {
	return &App{}
}

// startup stores the Wails runtime context for later runtime calls (dialogs).
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

// OpenedTrace is a trace with the file it came from.
type OpenedTrace struct {
	// Path is what to pass to PickSourceFolder. It is "" for an example.
	Path string `json:"path"`
	// Example is what LoadExample was called with, "" for a file.
	Example string              `json:"example"`
	Summary *model.TraceSummary `json:"summary"`
}

// OpenTrace parses the execution trace at path into a rendering-ready summary. The code
// it shows is read from where the traced program was built, or, for what is not there,
// from below folder unless that is "". Open/parse failures are mapped to short,
// user-facing messages.
func (a *App) OpenTrace(path, folder string) (*OpenedTrace, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, errors.New(classifyOpenError(err))
	}
	defer f.Close()
	sum, err := load.Trace(f, source.Disk, folder)
	if err != nil {
		return nil, errors.New(classifyOpenError(err))
	}
	return &OpenedTrace{Path: path, Summary: sum}, nil
}

// OpenTraceDialog shows a native file picker and parses the chosen trace.
// It returns (nil, nil) when the user cancels the dialog.
func (a *App) OpenTraceDialog() (*OpenedTrace, error) {
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Open Go execution trace",
		Filters: []runtime.FileFilter{
			{DisplayName: "Trace files (*.out, *.trace)", Pattern: "*.out;*.trace"},
			{DisplayName: "All files (*.*)", Pattern: "*.*"},
		},
	})
	if err != nil {
		return nil, errors.New("Couldn't open the file picker — please try again.")
	}
	if path == "" {
		return nil, nil // user cancelled
	}
	return a.OpenTrace(path, "")
}

// PickSourceFolder shows a native folder picker and opens the trace at path again with
// the source code from the chosen folder. This is for a trace of a program that was built
// somewhere else. It returns (nil, nil) when the user cancels the dialog.
func (a *App) PickSourceFolder(path string) (*OpenedTrace, error) {
	folder, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Choose the folder with the source code of the traced program",
	})
	if err != nil {
		return nil, errors.New("Couldn't open the folder picker — please try again.")
	}
	if folder == "" {
		return nil, nil // user cancelled
	}
	return a.OpenTrace(path, folder)
}

// LoadExample opens a trace the app brings along, so that those who have none yet can see
// what the views show. Package sample has their names.
func (a *App) LoadExample(name string) (*OpenedTrace, error) {
	sum, err := sample.Load(name)
	if err != nil {
		return nil, errors.New("Couldn't open that example.")
	}
	return &OpenedTrace{Example: name, Summary: sum}, nil
}

// Update is a release that is newer than the running app.
type Update struct {
	Current string `json:"current"`
	Latest  string `json:"latest"`
	// Installs says that InstallUpdate can be called.
	Installs bool `json:"installs"`
}

// Version returns the version of the app, such as "v0.5.0", or "" for a local build.
func (a *App) Version() string {
	if v := versionIn(config); v != localBuild {
		return v
	}
	return ""
}

// CheckForUpdate asks GitHub for the latest release. It returns (nil, nil) when that is not
// newer than this app, and for a local build, which does not ask.
func (a *App) CheckForUpdate() (*Update, error) {
	current := a.Version()
	if current == "" {
		return nil, nil
	}
	// Not a.ctx: the window can ask before startup was called.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	release, err := update.Newer(ctx, current)
	if err != nil || release == nil {
		return nil, err
	}
	return &Update{
		Current:  current,
		Latest:   release.Version,
		Installs: release.Installable() && update.Installed() != "",
	}, nil
}

// InstallUpdate puts the latest release in place of this app, starts it and quits. After an
// error this app goes on, and is still the one that is installed. While it downloads it emits
// the event "update:progress" with the percent that is there.
func (a *App) InstallUpdate() error {
	app := update.Installed()
	if app == "" {
		return errors.New("it is not known where this app is")
	}
	ctx, cancel := context.WithTimeout(a.ctx, 5*time.Minute)
	defer cancel()
	release, err := update.Newer(ctx, a.Version())
	if err != nil {
		return err
	}
	if release == nil {
		return errors.New("there is no newer release any more")
	}
	progress := func(percent int) { runtime.EventsEmit(a.ctx, "update:progress", percent) }
	err = release.Install(ctx, app, progress, func(app string) error {
		// -n, because this one still runs.
		return exec.Command("/usr/bin/open", "-n", app).Run()
	})
	if err != nil {
		return err
	}
	runtime.Quit(a.ctx)
	return nil
}
