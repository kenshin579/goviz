package main

import (
	"cmp"
	"embed"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	// Create an instance of the app structure
	app := NewApp()

	// Create application with options
	err := wails.Run(&options.App{
		Title:     "GoViz",
		Width:     1280,
		Height:    800,
		MinWidth:  780,
		MinHeight: 600,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: &options.RGBA{R: 27, G: 38, B: 54, A: 1},
		OnStartup:        app.startup,
		Bind: []interface{}{
			app,
		},
		// Puts "About GoViz" into the menu. The text is set before the window has a language.
		// Without any options for the Mac, Wails also turns the green button of the window off.
		Mac: &mac.Options{
			About: &mac.AboutInfo{Title: "GoViz", Message: cmp.Or(app.Version(), "Dev build")},
		},
	})

	if err != nil {
		println("Error:", err.Error())
	}
}
