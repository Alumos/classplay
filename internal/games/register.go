package games

import (
	"classplay/internal/games/g2048"
	"classplay/internal/games/gomoku"
	"classplay/internal/games/ludo"
	"classplay/internal/games/reaction"
	"classplay/internal/games/weiqi"
	"classplay/internal/games/xiangqi"
	"classplay/internal/platform"
)

// RegisterAll registers every built-in mini-game module.
// To add a new game in the future, create internal/games/<id>/ and add one line here.
func RegisterAll(reg *platform.Registry) error {
	modules := []platform.GameModule{
		gomoku.New(),
		xiangqi.New(),
		ludo.New(),
		weiqi.New(),
		g2048.New(),
		reaction.New(),
	}
	for _, m := range modules {
		if err := reg.Register(m); err != nil {
			return err
		}
	}
	return nil
}
