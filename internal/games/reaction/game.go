package reaction

import (
	"errors"
	"math"

	"classplay/internal/platform"
)

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "reaction",
		Name:        "反应力测试",
		Subtitle:    "五轮视觉毫秒极速测速",
		Description: "等待屏幕由红转绿的瞬间立即点击，完成 5 轮有效测试计算平均反应时间（越低越强）。",
		Category:    "reflex",
		Kind:        platform.KindSolo,
		ScoreMode:   platform.ScoreModeMin,
		ScoreUnit:   "ms",
		MinPlayers:  1,
		MaxPlayers:  1,
		SupportsBot: false,
		Tags:        []string{"单人", "手速", "测试"},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	// Prefer recomputing average from the 5 submitted rounds to keep leaderboard fair.
	if meta != nil {
		if rawRounds, ok := meta["rounds"].([]any); ok && len(rawRounds) == 5 {
			var sum float64
			best := math.MaxFloat64
			rounds := make([]int, 0, 5)
			for _, item := range rawRounds {
				f, ok := item.(float64)
				if !ok || math.IsNaN(f) || f < 80 || f > 5000 {
					return 0, nil, errors.New("单轮反应成绩不在有效范围 (80~5000ms)")
				}
				r := math.Round(f)
				rounds = append(rounds, int(r))
				sum += r
				if r < best {
					best = r
				}
			}
			avg := math.Round(sum / 5.0)
			return avg, map[string]any{
				"rounds": rounds,
				"bestMs": int(best),
			}, nil
		}
	}
	if math.IsNaN(score) || math.IsInf(score, 0) || score < 80 || score > 5000 {
		return 0, nil, errors.New("反应成绩不在有效范围 (80~5000ms)")
	}
	return math.Round(score), map[string]any{}, nil
}

func (m *Module) NewMatch(_ []platform.SeatPlayer, _ map[string]any) (platform.MatchEngine, error) {
	return nil, errors.New("反应力测试为单人游戏")
}
