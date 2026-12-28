package g2048

import (
	"errors"
	"math"

	"classplay/internal/platform"
)

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "2048",
		Name:        "2048",
		Subtitle:    "经典数字合成益智挑战",
		Description: "使用方向键或 WASD 合并相同数字方块，冲击 2048 与班级最高分纪录。",
		Category:    "puzzle",
		Kind:        platform.KindSolo,
		ScoreMode:   platform.ScoreModeMax,
		ScoreUnit:   "分",
		MinPlayers:  1,
		MaxPlayers:  1,
		SupportsBot: false,
		Tags:        []string{"单人", "益智", "数字"},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	if math.IsNaN(score) || math.IsInf(score, 0) || score < 0 || score > 4000000 {
		return 0, nil, errors.New("无效的 2048 分数")
	}
	cleanScore := math.Floor(score)
	outMeta := map[string]any{}
	if meta != nil {
		if v, ok := asInt(meta["maxTile"]); ok && v >= 2 && v <= 131072 && (v&(v-1)) == 0 {
			outMeta["maxTile"] = v
		}
		if v, ok := asInt(meta["moves"]); ok && v >= 0 && v <= 100000 {
			outMeta["moves"] = v
		}
		if v, ok := asInt(meta["durationSec"]); ok && v >= 0 && v <= 86400 {
			outMeta["durationSec"] = v
		}
	}
	return cleanScore, outMeta, nil
}

func (m *Module) NewMatch(_ []platform.SeatPlayer, _ map[string]any) (platform.MatchEngine, error) {
	return nil, errors.New("2048 为单人游戏")
}

func asInt(v any) (int, bool) {
	switch n := v.(type) {
	case float64:
		return int(n), true
	case int:
		return n, true
	default:
		return 0, false
	}
}
