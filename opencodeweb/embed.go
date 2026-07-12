package opencodeweb

import "embed"

//go:embed all:dist all:dist-pk
var StaticFS embed.FS
