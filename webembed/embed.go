package webembed

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var distFS embed.FS

// DistFS returns the embedded frontend build directory (web/dist copied into webembed/dist).
func DistFS() (fs.FS, error) {
	return fs.Sub(distFS, "dist")
}
