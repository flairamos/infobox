package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"

	"infobox/internal/model"
	"infobox/internal/service"
)

// Wails embeds the built frontend into the binary. Run `wails3 build` or
// `wails3 dev` to populate frontend/dist.
//
//go:embed all:frontend/dist
var assets embed.FS

func main() {
	svc, err := service.NewSocialService()
	if err != nil {
		log.Fatalf("open local store: %v", err)
	}

	// Typed event so the generated TypeScript bindings know the payload shape.
	application.RegisterEvent[model.Encounter]("card:received")

	app := application.New(application.Options{
		Name:        "InfoBox",
		Description: "Tap-to-share social profile card",
		Services: []application.Service{
			application.NewService(svc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})
	svc.Attach(app)

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "InfoBox",
		Width:            430,
		Height:           900,
		MinWidth:         390,
		MinHeight:        680,
		BackgroundColour: application.NewRGB(9, 11, 18),
		URL:              "/",
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 36,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
