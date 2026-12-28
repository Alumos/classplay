package snooker

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand"
	"sort"

	"classplay/internal/platform"
)

const (
	TableW     = 900.0
	TableH     = 450.0
	BallR      = 11.5
	BaulkX     = 195.0
	DRadius    = 75.0
	CenterY    = TableH / 2.0
	CornerPR   = 23.0
	MiddlePR   = 21.5
	MaxSimStep = 960 // 8 seconds at 120Hz
	SimDT      = 1.0 / 120.0
)

type pocket struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	R float64 `json:"r"`
}

var pockets = []pocket{
	{X: 6, Y: 6, R: CornerPR},
	{X: TableW / 2, Y: 0, R: MiddlePR},
	{X: TableW - 6, Y: 6, R: CornerPR},
	{X: 6, Y: TableH - 6, R: CornerPR},
	{X: TableW / 2, Y: TableH, R: MiddlePR},
	{X: TableW - 6, Y: TableH - 6, R: CornerPR},
}

// Snooker official spot coordinates (for values 2..7: Yellow, Green, Brown, Blue, Pink, Black).
var snookerColorSpots = map[int][2]float64{
	2: {BaulkX, CenterY + DRadius}, // Yellow
	3: {BaulkX, CenterY - DRadius}, // Green
	4: {BaulkX, CenterY},           // Brown
	5: {TableW / 2, CenterY},       // Blue
	6: {660, CenterY},              // Pink
	7: {822, CenterY},              // Black
}

var colorNamesZH = map[int]string{
	1: "红球",
	2: "黄球",
	3: "绿球",
	4: "棕球",
	5: "蓝球",
	6: "粉球",
	7: "黑球",
}

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "snooker",
		Name:        "台球厅 · 斯诺克",
		Subtitle:    "2D 真实物理引擎 · 斯诺克 / 中式八球",
		Description: "服务端确定性 2D 物理模拟（高杆/低杆/左右加塞、瞄准折射预测、60帧同步回放），支持 6 红球课堂快赛、15 红球标准斯诺克、中式黑八与 AI 陪练。",
		Category:    "board",
		Kind:        platform.KindMultiplayer,
		ScoreMode:   platform.ScoreModeWins,
		ScoreUnit:   "胜",
		MinPlayers:  2,
		MaxPlayers:  2,
		SupportsBot: true,
		Tags:        []string{"双人联机", "真实物理", "斯诺克/黑八", "支持AI"},
		Options: []platform.GameOptionSpec{
			{
				Key:     "mode",
				Label:   "赛制模式",
				Type:    "select",
				Default: "snooker6",
				Choices: []platform.OptionChoice{
					{Label: "6 红球斯诺克（推荐·课堂快赛）", Value: "snooker6"},
					{Label: "15 红球标准斯诺克", Value: "snooker15"},
					{Label: "中式八球（黑八）", Value: "8ball"},
				},
			},
		},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return 0, nil, errors.New("台球厅为联机对战游戏（单人可建房加 AI 机器人练习）")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, options map[string]any) (platform.MatchEngine, error) {
	if len(players) != 2 {
		return nil, errors.New("台球对局需要 2 位玩家")
	}
	mode := "snooker6"
	if options != nil {
		if v, ok := options["mode"].(string); ok && (v == "snooker6" || v == "snooker15" || v == "8ball") {
			mode = v
		}
	}

	balls := rackBalls(mode)
	phase := "place_cue"
	target := "red"
	lastAction := fmt.Sprintf("开球！请 %s 在 D 区摆放白球并开球", players[0].Nickname)
	if mode == "8ball" {
		phase = "aim"
		target = "open"
		lastAction = fmt.Sprintf("中式八球开局！轮到 %s 击球开球", players[0].Nickname)
	}

	return &Match{
		players:      players,
		mode:         mode,
		balls:        balls,
		turn:         0,
		phase:        phase,
		targetType:   target,
		clearColor:   2,
		winnerSeat:   -1,
		lastAction:   lastAction,
		shotSeq:      0,
		remainingRed: countReds(balls),
	}, nil
}

type Ball struct {
	ID     int     `json:"id"`
	Kind   string  `json:"kind"`   // "cue" | "red" | "color" | "solid" | "stripe" | "eight"
	Value  int     `json:"value"`  // Snooker points (1..7) or 8-ball number (1..15)
	Color  string  `json:"color"`  // hex color
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	VX     float64 `json:"-"`
	VY     float64 `json:"-"`
	Potted bool    `json:"potted"`
}

// ShotEvent marks audio/visual events at a given replay frame index.
type ShotEvent struct {
	Frame     int     `json:"frame"`
	Kind      string  `json:"kind"` // "hit" | "rail" | "pot"
	Intensity float64 `json:"intensity,omitempty"`
	BallID    int     `json:"ballId,omitempty"`
}

// ShotReplay carries compact 60Hz keyframes for smooth client animation.
type ShotReplay struct {
	Seq    int             `json:"seq"`
	Angle  float64         `json:"angle"`
	Power  float64         `json:"power"`
	SpinX  float64         `json:"spinX"`
	SpinY  float64         `json:"spinY"`
	Frames [][][3]float64  `json:"frames"` // each frame: list of [ballId, x, y] (only active/on-table balls)
	Events []ShotEvent     `json:"events,omitempty"`
}

type StateView struct {
	Mode          string      `json:"mode"`
	TableW        float64     `json:"tableW"`
	TableH        float64     `json:"tableH"`
	BallR         float64     `json:"ballR"`
	BaulkX        float64     `json:"baulkX"`
	DRadius       float64     `json:"dRadius"`
	Balls         []Ball      `json:"balls"`
	Turn          int         `json:"turn"`
	Phase         string      `json:"phase"` // "place_cue" | "aim" | "finished"
	TargetType    string      `json:"targetType"`
	ClearColor    int         `json:"clearColor"`
	Groups        [2]int      `json:"groups"` // 8-ball: 0=unassigned, 1=solid(1-7), 2=stripe(9-15)
	Scores        [2]int      `json:"scores"`
	CurrentBreak  int         `json:"currentBreak"`
	HighestBreak  [2]int      `json:"highestBreak"`
	RemainingRed  int         `json:"remainingRed"`
	LastAction    string      `json:"lastAction"`
	LastFoul      bool        `json:"lastFoul"`
	LastShot      *ShotReplay `json:"lastShot,omitempty"`
	Finished      bool        `json:"finished"`
	WinnerSeat    int         `json:"winnerSeat"`
	IsDraw        bool        `json:"isDraw"`
}

type Match struct {
	players      []platform.SeatPlayer
	mode         string
	balls        []Ball
	turn         int
	phase        string
	targetType   string // snooker: "red"|"color"|"clear"; 8ball: "open"|"solid"|"stripe"|"eight"
	clearColor   int    // snooker clear sequence 2..7
	groups       [2]int // 8ball groups: 0=none, 1=solid, 2=stripe
	scores       [2]int
	currentBreak int
	highestBreak [2]int
	remainingRed int
	lastAction   string
	lastFoul     bool
	lastShot     *ShotReplay
	shotSeq      int
	finished     bool
	winnerSeat   int
	isDraw       bool
}

func rackBalls(mode string) []Ball {
	if mode == "8ball" {
		return rackEightBall()
	}
	redRows := 3 // 6 reds (1+2+3)
	if mode == "snooker15" {
		redRows = 5 // 15 reds (1+2+3+4+5)
	}
	balls := []Ball{
		{ID: 0, Kind: "cue", Value: 0, Color: "#f8fafc", X: BaulkX - 38, Y: CenterY + 26},
		{ID: 2, Kind: "color", Value: 2, Color: "#facc15", X: snookerColorSpots[2][0], Y: snookerColorSpots[2][1]},
		{ID: 3, Kind: "color", Value: 3, Color: "#16a34a", X: snookerColorSpots[3][0], Y: snookerColorSpots[3][1]},
		{ID: 4, Kind: "color", Value: 4, Color: "#92400e", X: snookerColorSpots[4][0], Y: snookerColorSpots[4][1]},
		{ID: 5, Kind: "color", Value: 5, Color: "#2563eb", X: snookerColorSpots[5][0], Y: snookerColorSpots[5][1]},
		{ID: 6, Kind: "color", Value: 6, Color: "#ec4899", X: snookerColorSpots[6][0], Y: snookerColorSpots[6][1]},
		{ID: 7, Kind: "color", Value: 7, Color: "#18181b", X: snookerColorSpots[7][0], Y: snookerColorSpots[7][1]},
	}
	// Rack red triangle right behind Pink spot.
	startX := snookerColorSpots[6][0] + BallR*2 + 5
	dx := BallR * math.Sqrt(3) * 1.03
	dy := BallR * 2.04
	id := 10
	for row := 0; row < redRows; row++ {
		x := startX + float64(row)*dx
		topY := CenterY - float64(row)*dy/2
		for col := 0; col <= row; col++ {
			balls = append(balls, Ball{
				ID:    id,
				Kind:  "red",
				Value: 1,
				Color: "#dc2626",
				X:     round1(x),
				Y:     round1(topY + float64(col)*dy),
			})
			id++
		}
	}
	return balls
}

func rackEightBall() []Ball {
	// Standard 15-ball colors (1-7 solid, 8 black, 9-15 stripe)
	palette := map[int]string{
		1: "#eab308", 2: "#2563eb", 3: "#dc2626", 4: "#7c3aed",
		5: "#f97316", 6: "#16a34a", 7: "#991b1b", 8: "#18181b",
		9: "#eab308", 10: "#2563eb", 11: "#dc2626", 12: "#7c3aed",
		13: "#f97316", 14: "#16a34a", 15: "#991b1b",
	}
	// Triangle order: 8-ball in center, solid & stripe in opposite back corners.
	order := []int{
		1,
		9, 2,
		3, 8, 10,
		11, 4, 12, 5,
		6, 13, 14, 7, 15,
	}
	balls := []Ball{
		{ID: 0, Kind: "cue", Value: 0, Color: "#f8fafc", X: 225, Y: CenterY},
	}
	startX := 665.0
	dx := BallR * math.Sqrt(3) * 1.03
	dy := BallR * 2.04
	idx := 0
	for row := 0; row < 5; row++ {
		x := startX + float64(row)*dx
		topY := CenterY - float64(row)*dy/2
		for col := 0; col <= row; col++ {
			num := order[idx]
			idx++
			kind := "solid"
			if num == 8 {
				kind = "eight"
			} else if num >= 9 {
				kind = "stripe"
			}
			balls = append(balls, Ball{
				ID:    num,
				Kind:  kind,
				Value: num,
				Color: palette[num],
				X:     round1(x),
				Y:     round1(topY + float64(col)*dy),
			})
		}
	}
	return balls
}

func countReds(balls []Ball) int {
	n := 0
	for _, b := range balls {
		if b.Kind == "red" && !b.Potted {
			n++
		}
	}
	return n
}

func (g *Match) StateFor(_ int) any {
	ballsCopy := make([]Ball, len(g.balls))
	copy(ballsCopy, g.balls)
	return StateView{
		Mode:         g.mode,
		TableW:       TableW,
		TableH:       TableH,
		BallR:        BallR,
		BaulkX:       BaulkX,
		DRadius:      DRadius,
		Balls:        ballsCopy,
		Turn:         g.turn,
		Phase:        g.phase,
		TargetType:   g.targetType,
		ClearColor:   g.clearColor,
		Groups:       g.groups,
		Scores:       g.scores,
		CurrentBreak: g.currentBreak,
		HighestBreak: g.highestBreak,
		RemainingRed: countReds(g.balls),
		LastAction:   g.lastAction,
		LastFoul:     g.lastFoul,
		LastShot:     g.lastShot,
		Finished:     g.finished,
		WinnerSeat:   g.winnerSeat,
		IsDraw:       g.isDraw,
	}
}

func (g *Match) CurrentTurnSeat() int {
	if g.finished {
		return -1
	}
	return g.turn
}

func (g *Match) HandleAction(seat int, actionType string, payload json.RawMessage) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已经结束")
	}
	if seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你击球")
	}

	switch actionType {
	case "place_cue":
		var req struct {
			X float64 `json:"x"`
			Y float64 `json:"y"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("放球坐标无效")
		}
		return g.placeCue(seat, req.X, req.Y)

	case "shoot":
		var req struct {
			Angle float64 `json:"angle"`
			Power float64 `json:"power"`
			SpinX float64 `json:"spinX"`
			SpinY float64 `json:"spinY"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("击球参数无效")
		}
		return g.shoot(seat, req.Angle, req.Power, req.SpinX, req.SpinY)

	default:
		return platform.ActionResult{WinnerSeat: -1}, fmt.Errorf("不支持的操作: %s", actionType)
	}
}

func (g *Match) placeCue(seat int, x, y float64) (platform.ActionResult, error) {
	if g.phase != "place_cue" {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("当前无需放置白球")
	}
	if math.IsNaN(x) || math.IsNaN(y) {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("无效坐标")
	}
	if !g.isValidCueSpot(x, y) {
		if g.mode != "8ball" {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("白球必须摆放在左侧半圆形 D 区内且不与其他球重叠")
		}
		return platform.ActionResult{WinnerSeat: -1}, errors.New("白球不能与桌边或其他彩球重叠")
	}
	g.balls[0].X = round1(x)
	g.balls[0].Y = round1(y)
	g.balls[0].Potted = false
	g.balls[0].VX = 0
	g.balls[0].VY = 0
	g.phase = "aim"
	g.lastAction = fmt.Sprintf("%s 放好了白球，请瞄准击球！", g.players[seat].Nickname)
	return platform.ActionResult{WinnerSeat: -1}, nil
}

func (g *Match) isValidCueSpot(x, y float64) bool {
	if x < BallR+3 || x > TableW-BallR-3 || y < BallR+3 || y > TableH-BallR-3 {
		return false
	}
	if g.mode != "8ball" {
		// Snooker D-zone: x <= BaulkX and distance from (BaulkX, CenterY) <= DRadius
		if x > BaulkX+0.5 {
			return false
		}
		if math.Hypot(x-BaulkX, y-CenterY) > DRadius+0.5 {
			return false
		}
	}
	for i := 1; i < len(g.balls); i++ {
		if g.balls[i].Potted {
			continue
		}
		if math.Hypot(x-g.balls[i].X, y-g.balls[i].Y) < BallR*2.05 {
			return false
		}
	}
	return true
}

func (g *Match) shoot(seat int, angle, power, spinX, spinY float64) (platform.ActionResult, error) {
	if g.phase == "place_cue" {
		// Auto-accept current cue ball position if it's already valid (smooth UX on opening break!).
		if !g.balls[0].Potted && g.isValidCueSpot(g.balls[0].X, g.balls[0].Y) {
			g.phase = "aim"
		} else {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("请先在球桌上摆放白球")
		}
	}
	if g.phase != "aim" {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("当前状态不可击球")
	}
	if math.IsNaN(angle) || math.IsInf(angle, 0) || math.IsNaN(power) || math.IsInf(power, 0) {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("击球角度或力度无效")
	}

	power = clamp(power, 0.06, 1.0)
	spinX = clamp(spinX, -1.0, 1.0)
	spinY = clamp(spinY, -1.0, 1.0)

	sim := g.simulateShot(angle, power, spinX, spinY)
	g.shotSeq++
	sim.replay.Seq = g.shotSeq
	g.lastShot = &sim.replay

	if g.mode == "8ball" {
		return g.resolveEightBall(seat, sim), nil
	}
	return g.resolveSnooker(seat, sim), nil
}

type simOutcome struct {
	firstHitIdx  int // index into g.balls (-1 if missed all)
	pottedIdxs   []int
	cueScratched bool
	replay       ShotReplay
}

func (g *Match) simulateShot(angle, power, spinX, spinY float64) simOutcome {
	speed := 170.0 + power*1180.0
	dirX := math.Cos(angle)
	dirY := math.Sin(angle)

	g.balls[0].VX = dirX * speed
	g.balls[0].VY = dirY * speed
	g.balls[0].Potted = false

	out := simOutcome{
		firstHitIdx: -1,
		replay: ShotReplay{
			Angle: angle,
			Power: round2(power),
			SpinX: round2(spinX),
			SpinY: round2(spinY),
		},
	}

	cueSpinApplied := false
	sideSpin := spinX
	const (
		restitutionBall = 0.94
		restitutionRail = 0.84
		frictionAccel   = 205.0
		velDamp         = 0.9965
		stopThreshold   = 5.0
	)

	recordFrame := func() {
		if len(out.replay.Frames) >= 420 {
			return
		}
		frame := make([][3]float64, 0, len(g.balls))
		for i := range g.balls {
			if g.balls[i].Potted {
				continue
			}
			frame = append(frame, [3]float64{float64(g.balls[i].ID), round1(g.balls[i].X), round1(g.balls[i].Y)})
		}
		out.replay.Frames = append(out.replay.Frames, frame)
	}
	recordFrame()

	for step := 1; step <= MaxSimStep; step++ {
		frameIdx := len(out.replay.Frames)

		// 1. Advance positions & check pocket drops
		for i := range g.balls {
			b := &g.balls[i]
			if b.Potted {
				continue
			}
			b.X += b.VX * SimDT
			b.Y += b.VY * SimDT

			// Pocket check
			for _, pk := range pockets {
				if math.Hypot(b.X-pk.X, b.Y-pk.Y) < pk.R {
					b.Potted = true
					b.VX = 0
					b.VY = 0
					if i == 0 {
						out.cueScratched = true
					} else {
						out.pottedIdxs = append(out.pottedIdxs, i)
					}
					out.replay.Events = append(out.replay.Events, ShotEvent{
						Frame:  frameIdx,
						Kind:   "pot",
						BallID: b.ID,
					})
					break
				}
			}
			if b.Potted {
				continue
			}

			// Cushion bounce (skip near pockets to let balls enter mouths smoothly)
			hitRail := false
			if b.X < BallR {
				b.X = BallR
				b.VX = math.Abs(b.VX) * restitutionRail
				if i == 0 && math.Abs(sideSpin) > 0.05 {
					b.VY += sideSpin * math.Abs(b.VX) * 0.24
					sideSpin *= 0.45
				}
				hitRail = true
			} else if b.X > TableW-BallR {
				b.X = TableW - BallR
				b.VX = -math.Abs(b.VX) * restitutionRail
				if i == 0 && math.Abs(sideSpin) > 0.05 {
					b.VY -= sideSpin * math.Abs(b.VX) * 0.24
					sideSpin *= 0.45
				}
				hitRail = true
			}

			if b.Y < BallR {
				b.Y = BallR
				b.VY = math.Abs(b.VY) * restitutionRail
				if i == 0 && math.Abs(sideSpin) > 0.05 {
					b.VX -= sideSpin * math.Abs(b.VY) * 0.24
					sideSpin *= 0.45
				}
				hitRail = true
			} else if b.Y > TableH-BallR {
				b.Y = TableH - BallR
				b.VY = -math.Abs(b.VY) * restitutionRail
				if i == 0 && math.Abs(sideSpin) > 0.05 {
					b.VX += sideSpin * math.Abs(b.VY) * 0.24
					sideSpin *= 0.45
				}
				hitRail = true
			}

			if hitRail {
				spd := math.Hypot(b.VX, b.VY)
				if spd > 40 && len(out.replay.Events) < 60 {
					out.replay.Events = append(out.replay.Events, ShotEvent{
						Frame:     frameIdx,
						Kind:      "rail",
						Intensity: round2(clamp(spd/900.0, 0.1, 1.0)),
					})
				}
			}
		}

		// 2. Pairwise elastic ball-to-ball collisions
		minDist := BallR * 2.0
		for i := 0; i < len(g.balls); i++ {
			if g.balls[i].Potted {
				continue
			}
			for j := i + 1; j < len(g.balls); j++ {
				if g.balls[j].Potted {
					continue
				}
				dx := g.balls[j].X - g.balls[i].X
				dy := g.balls[j].Y - g.balls[i].Y
				distSq := dx*dx + dy*dy
				if distSq >= minDist*minDist || distSq < 1e-9 {
					continue
				}
				dist := math.Sqrt(distSq)
				nx := dx / dist
				ny := dy / dist

				// Resolve overlap cleanly
				overlap := (minDist - dist) * 0.501
				g.balls[i].X -= nx * overlap
				g.balls[i].Y -= ny * overlap
				g.balls[j].X += nx * overlap
				g.balls[j].Y += ny * overlap

				rvx := g.balls[j].VX - g.balls[i].VX
				rvy := g.balls[j].VY - g.balls[i].VY
				velAlongNormal := rvx*nx + rvy*ny
				if velAlongNormal > 0 {
					continue
				}

				if i == 0 && out.firstHitIdx == -1 {
					out.firstHitIdx = j
				}

				imp := -(1.0 + restitutionBall) * velAlongNormal / 2.0
				g.balls[i].VX -= imp * nx
				g.balls[i].VY -= imp * ny
				g.balls[j].VX += imp * nx
				g.balls[j].VY += imp * ny

				// Apply top/back spin (follow / draw) on cue ball's first object collision!
				if i == 0 && !cueSpinApplied && math.Abs(spinY) > 0.05 {
					cueSpinApplied = true
					followMag := spinY * imp * 0.48
					g.balls[0].VX += dirX * followMag
					g.balls[0].VY += dirY * followMag
				}

				if imp > 25 && len(out.replay.Events) < 60 {
					out.replay.Events = append(out.replay.Events, ShotEvent{
						Frame:     frameIdx,
						Kind:      "hit",
						Intensity: round2(clamp(imp/900.0, 0.1, 1.0)),
					})
				}
			}
		}

		// 3. Apply cloth rolling friction & check global rest
		moving := false
		for i := range g.balls {
			b := &g.balls[i]
			if b.Potted {
				continue
			}
			b.VX *= velDamp
			b.VY *= velDamp
			spd := math.Hypot(b.VX, b.VY)
			if spd <= stopThreshold {
				b.VX = 0
				b.VY = 0
			} else {
				newSpd := spd - frictionAccel*SimDT
				if newSpd <= stopThreshold {
					b.VX = 0
					b.VY = 0
				} else {
					ratio := newSpd / spd
					b.VX *= ratio
					b.VY *= ratio
					moving = true
				}
			}
		}

		if step%2 == 0 {
			recordFrame()
		}
		if !moving {
			recordFrame()
			break
		}
	}

	// Snap final coordinates cleanly to 0.1px
	for i := range g.balls {
		g.balls[i].X = round1(g.balls[i].X)
		g.balls[i].Y = round1(g.balls[i].Y)
		g.balls[i].VX = 0
		g.balls[i].VY = 0
	}
	return out
}

func (g *Match) resolveSnooker(seat int, sim simOutcome) platform.ActionResult {
	opp := 1 - seat
	pName := g.players[seat].Nickname

	foul := false
	foulReason := ""
	foulPts := 4

	if sim.cueScratched {
		foul = true
		foulReason = "母球（白球）落袋"
	}

	if sim.firstHitIdx == -1 {
		foul = true
		if foulReason == "" {
			foulReason = "空杆未碰到任何目标球"
		}
	} else {
		hit := g.balls[sim.firstHitIdx]
		if !g.isSnookerTarget(hit) {
			foul = true
			if hit.Value > foulPts {
				foulPts = hit.Value
			}
			if foulReason == "" {
				foulReason = fmt.Sprintf("先碰到了非目标球（%s）", colorNamesZH[hit.Value])
			}
		}
	}

	// Check every potted ball
	legalPotScore := 0
	pottedReds := 0
	pottedColors := make([]int, 0)
	for _, idx := range sim.pottedIdxs {
		b := g.balls[idx]
		if b.Kind == "red" {
			pottedReds++
			if g.targetType != "red" {
				foul = true
				if foulReason == "" {
					foulReason = "彩球回合误进红球"
				}
			} else {
				legalPotScore += b.Value
			}
		} else if b.Kind == "color" {
			pottedColors = append(pottedColors, idx)
			if g.targetType == "red" {
				foul = true
				if b.Value > foulPts {
					foulPts = b.Value
				}
				if foulReason == "" {
					foulReason = fmt.Sprintf("红球回合误进%s", colorNamesZH[b.Value])
				}
			} else if g.targetType == "clear" && b.Value != g.clearColor {
				foul = true
				if b.Value > foulPts {
					foulPts = b.Value
				}
				if foulReason == "" {
					foulReason = fmt.Sprintf("清彩阶段误进%s（应打%s）", colorNamesZH[b.Value], colorNamesZH[g.clearColor])
				}
			} else if g.targetType == "color" && len(pottedColors) > 1 {
				foul = true
				if b.Value > foulPts {
					foulPts = b.Value
				}
				if foulReason == "" {
					foulReason = "同时打进多颗彩球"
				}
			} else {
				legalPotScore += b.Value
			}
		}
	}

	if g.targetType == "clear" && g.clearColor > foulPts && foul {
		foulPts = g.clearColor
	}

	// Respot potted colors whenever reds remain, or on any foul, or during "color" nomination phase.
	redsLeft := countReds(g.balls)
	if foul || g.targetType != "clear" {
		for _, idx := range pottedColors {
			g.respotSnookerColor(idx)
		}
	}

	g.remainingRed = redsLeft
	g.lastFoul = foul

	if foul {
		g.scores[opp] += foulPts
		g.currentBreak = 0
		g.turn = opp
		if redsLeft > 0 {
			g.targetType = "red"
		} else {
			g.targetType = "clear"
			g.clearColor = g.lowestRemainingColor()
		}
		if sim.cueScratched {
			g.phase = "place_cue"
			g.balls[0].X = BaulkX - 36
			g.balls[0].Y = CenterY
		} else {
			g.phase = "aim"
		}
		g.lastAction = fmt.Sprintf("%s 犯规（%s），对手 %s 获得 +%d 罚分！", pName, foulReason, g.players[opp].Nickname, foulPts)
		return platform.ActionResult{WinnerSeat: -1, Event: g.lastAction}
	}

	// Legal shot!
	if legalPotScore > 0 {
		g.scores[seat] += legalPotScore
		g.currentBreak += legalPotScore
		if g.currentBreak > g.highestBreak[seat] {
			g.highestBreak[seat] = g.currentBreak
		}
		g.phase = "aim"

		switch g.targetType {
		case "red":
			g.targetType = "color"
			g.lastAction = fmt.Sprintf("%s 精准打进 %d 颗红球（+%d 分，单杆 %d）！接下来请击打彩球", pName, pottedReds, legalPotScore, g.currentBreak)
		case "color":
			if redsLeft > 0 {
				g.targetType = "red"
				g.lastAction = fmt.Sprintf("%s 彩球入袋（+%d 分，单杆 %d）！请继续击打红球", pName, legalPotScore, g.currentBreak)
			} else {
				g.targetType = "clear"
				g.clearColor = g.lowestRemainingColor()
				g.lastAction = fmt.Sprintf("%s 彩球入袋（+%d 分，单杆 %d）！进入清彩阶段，请按序击打%s", pName, legalPotScore, g.currentBreak, colorNamesZH[g.clearColor])
			}
		case "clear":
			nextColor := g.lowestRemainingColor()
			if nextColor == 0 {
				// All balls cleared! Decide winner or respotted black on tie.
				if g.scores[0] == g.scores[1] {
					// Respotted black sudden death!
					for i := range g.balls {
						if g.balls[i].Kind == "color" && g.balls[i].Value == 7 {
							g.respotSnookerColor(i)
							break
						}
					}
					g.clearColor = 7
					g.turn = opp
					g.currentBreak = 0
					g.lastAction = "清台平分！黑球重置进入争黑加赛！"
					return platform.ActionResult{WinnerSeat: -1, Event: g.lastAction}
				}
				winner := 0
				if g.scores[1] > g.scores[0] {
					winner = 1
				}
				g.finished = true
				g.phase = "finished"
				g.winnerSeat = winner
				summary := fmt.Sprintf("完美清台！最终比分 %d : %d，%s 获胜！", g.scores[0], g.scores[1], g.players[winner].Nickname)
				g.lastAction = summary
				return platform.ActionResult{Finished: true, WinnerSeat: winner, Summary: summary}
			}
			g.clearColor = nextColor
			g.lastAction = fmt.Sprintf("%s 漂亮收袋（+%d 分，单杆 %d）！下一目标：%s", pName, legalPotScore, g.currentBreak, colorNamesZH[nextColor])
		}
		return platform.ActionResult{WinnerSeat: -1}
	}

	// Legal safety / miss -> switch turn
	g.currentBreak = 0
	g.turn = opp
	g.phase = "aim"
	if redsLeft > 0 {
		g.targetType = "red"
	} else {
		g.targetType = "clear"
		g.clearColor = g.lowestRemainingColor()
	}
	g.lastAction = fmt.Sprintf("%s 未进袋，换由 %s 击球", pName, g.players[opp].Nickname)
	return platform.ActionResult{WinnerSeat: -1}
}

func (g *Match) isSnookerTarget(b Ball) bool {
	switch g.targetType {
	case "red":
		return b.Kind == "red"
	case "color":
		return b.Kind == "color"
	case "clear":
		return b.Kind == "color" && b.Value == g.clearColor
	default:
		return false
	}
}

func (g *Match) lowestRemainingColor() int {
	lowest := 99
	for _, b := range g.balls {
		if b.Kind == "color" && !b.Potted && b.Value < lowest {
			lowest = b.Value
		}
	}
	if lowest == 99 {
		return 0
	}
	return lowest
}

func (g *Match) respotSnookerColor(idx int) {
	val := g.balls[idx].Value
	// Try own spot first, then highest available color spot, then slide toward top cushion.
	candidates := [][2]float64{snookerColorSpots[val]}
	for v := 7; v >= 2; v-- {
		if v != val {
			candidates = append(candidates, snookerColorSpots[v])
		}
	}
	for _, pt := range candidates {
		if g.isSpotFree(pt[0], pt[1], idx) {
			g.balls[idx].X = round1(pt[0])
			g.balls[idx].Y = round1(pt[1])
			g.balls[idx].Potted = false
			return
		}
	}
	// Fallback: slide horizontally from own spot toward top cushion.
	base := snookerColorSpots[val]
	for offset := 4.0; offset < 300.0; offset += 4.0 {
		for _, sign := range []float64{1, -1} {
			nx := base[0] + sign*offset
			if nx >= BallR+4 && nx <= TableW-BallR-4 && g.isSpotFree(nx, base[1], idx) {
				g.balls[idx].X = round1(nx)
				g.balls[idx].Y = round1(base[1])
				g.balls[idx].Potted = false
				return
			}
		}
	}
	g.balls[idx].X = round1(base[0])
	g.balls[idx].Y = round1(base[1])
	g.balls[idx].Potted = false
}

func (g *Match) isSpotFree(x, y float64, ignoreIdx int) bool {
	for i, b := range g.balls {
		if i == ignoreIdx || b.Potted {
			continue
		}
		if math.Hypot(x-b.X, y-b.Y) < BallR*2.04 {
			return false
		}
	}
	return true
}

func (g *Match) resolveEightBall(seat int, sim simOutcome) platform.ActionResult {
	opp := 1 - seat
	pName := g.players[seat].Nickname

	pottedEight := false
	pottedSolids := 0
	pottedStripes := 0
	for _, idx := range sim.pottedIdxs {
		switch g.balls[idx].Kind {
		case "eight":
			pottedEight = true
		case "solid":
			pottedSolids++
		case "stripe":
			pottedStripes++
		}
	}

	myGroup := g.groups[seat] // 0=open, 1=solid, 2=stripe
	onEight := myGroup != 0 && g.countGroupLeft(myGroup) == 0

	// Check foul
	foul := sim.cueScratched || sim.firstHitIdx == -1
	foulReason := ""
	if sim.cueScratched {
		foulReason = "白球落袋"
	} else if sim.firstHitIdx == -1 {
		foulReason = "空杆未碰球"
	} else {
		hit := g.balls[sim.firstHitIdx]
		if onEight {
			if hit.Kind != "eight" {
				foul = true
				foulReason = "应先击打黑八"
			}
		} else if myGroup == 1 && hit.Kind != "solid" {
			foul = true
			foulReason = "先碰到了非己方全色球"
		} else if myGroup == 2 && hit.Kind != "stripe" {
			foul = true
			foulReason = "先碰到了非己方花色球"
		} else if myGroup == 0 && hit.Kind == "eight" {
			foul = true
			foulReason = "分花色前不能先碰黑八"
		}
	}

	// 8-ball potted -> game decides immediately!
	if pottedEight {
		if onEight && !foul {
			g.finished = true
			g.phase = "finished"
			g.winnerSeat = seat
			summary := fmt.Sprintf("%s 稳稳打进黑八，拿下中式八球胜利！", pName)
			g.lastAction = summary
			return platform.ActionResult{Finished: true, WinnerSeat: seat, Summary: summary}
		}
		g.finished = true
		g.phase = "finished"
		g.winnerSeat = opp
		reason := "提前误进黑八"
		if onEight && foul {
			reason = fmt.Sprintf("击打黑八时犯规（%s）", foulReason)
		}
		summary := fmt.Sprintf("%s %s，%s 直接获胜！", pName, reason, g.players[opp].Nickname)
		g.lastAction = summary
		return platform.ActionResult{Finished: true, WinnerSeat: opp, Summary: summary}
	}

	g.lastFoul = foul
	// Update score displays to show balls cleared out of 7.
	if g.groups[0] == 1 {
		g.scores[0] = 7 - g.countGroupLeft(1)
		g.scores[1] = 7 - g.countGroupLeft(2)
	} else if g.groups[0] == 2 {
		g.scores[0] = 7 - g.countGroupLeft(2)
		g.scores[1] = 7 - g.countGroupLeft(1)
	}

	if foul {
		g.turn = opp
		g.phase = "place_cue"
		g.currentBreak = 0
		g.updateEightBallTarget()
		g.lastAction = fmt.Sprintf("%s 犯规（%s），%s 获得全场自由球！", pName, foulReason, g.players[opp].Nickname)
		return platform.ActionResult{WinnerSeat: -1, Event: g.lastAction}
	}

	// Assign groups on first legal solid/stripe pot when open table.
	if myGroup == 0 && (pottedSolids > 0 || pottedStripes > 0) {
		if pottedSolids >= pottedStripes {
			g.groups[seat] = 1
			g.groups[opp] = 2
			myGroup = 1
		} else {
			g.groups[seat] = 2
			g.groups[opp] = 1
			myGroup = 2
		}
		if g.groups[0] == 1 {
			g.scores[0] = 7 - g.countGroupLeft(1)
			g.scores[1] = 7 - g.countGroupLeft(2)
		} else {
			g.scores[0] = 7 - g.countGroupLeft(2)
			g.scores[1] = 7 - g.countGroupLeft(1)
		}
	}

	pottedOwn := (myGroup == 1 && pottedSolids > 0) || (myGroup == 2 && pottedStripes > 0)
	if pottedOwn {
		g.currentBreak++
		g.phase = "aim"
		g.updateEightBallTarget()
		label := "全色球"
		if myGroup == 2 {
			label = "花色球"
		}
		g.lastAction = fmt.Sprintf("%s 打进己方%s！继续连击", pName, label)
		return platform.ActionResult{WinnerSeat: -1}
	}

	g.currentBreak = 0
	g.turn = opp
	g.phase = "aim"
	g.updateEightBallTarget()
	g.lastAction = fmt.Sprintf("%s 未进己方球，换由 %s 击球", pName, g.players[opp].Nickname)
	return platform.ActionResult{WinnerSeat: -1}
}

func (g *Match) countGroupLeft(group int) int {
	want := "solid"
	if group == 2 {
		want = "stripe"
	}
	n := 0
	for _, b := range g.balls {
		if b.Kind == want && !b.Potted {
			n++
		}
	}
	return n
}

func (g *Match) updateEightBallTarget() {
	grp := g.groups[g.turn]
	if grp == 0 {
		g.targetType = "open"
	} else if g.countGroupLeft(grp) == 0 {
		g.targetType = "eight"
	} else if grp == 1 {
		g.targetType = "solid"
	} else {
		g.targetType = "stripe"
	}
}

func (g *Match) HandleResign(seat int) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已经结束")
	}
	winner := 1 - seat
	g.finished = true
	g.phase = "finished"
	g.winnerSeat = winner
	summary := fmt.Sprintf("%s 认输，%s 获胜！", g.players[seat].Nickname, g.players[winner].Nickname)
	g.lastAction = summary
	return platform.ActionResult{Finished: true, WinnerSeat: winner, Summary: summary}, nil
}

func (g *Match) RunBotStep(seat int) (platform.ActionResult, bool, error) {
	if g.finished || seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, false, nil
	}
	if g.phase == "place_cue" {
		// Pick a clean spot inside the D-zone (or center-left for 8-ball).
		spots := [][2]float64{
			{BaulkX - 35, CenterY + 24},
			{BaulkX - 35, CenterY - 24},
			{BaulkX - 50, CenterY},
			{BaulkX - 18, CenterY + 42},
			{BaulkX - 18, CenterY - 42},
		}
		for _, s := range spots {
			if g.isValidCueSpot(s[0], s[1]) {
				res, err := g.placeCue(seat, s[0], s[1])
				return res, err == nil, err
			}
		}
		res, err := g.placeCue(seat, BaulkX-30, CenterY)
		return res, err == nil, err
	}

	cue := g.balls[0]
	type candidate struct {
		angle float64
		power float64
		score float64
	}
	var best *candidate

	targets := g.botTargetIndices(seat)
	for _, idx := range targets {
		tb := g.balls[idx]
		for _, pk := range pockets {
			// Ghost ball point behind target along pocket->target line.
			vx := tb.X - pk.X
			vy := tb.Y - pk.Y
			dTP := math.Hypot(vx, vy)
			if dTP < 1 {
				continue
			}
			gx := tb.X + (vx/dTP)*(BallR*2.0)
			gy := tb.Y + (vy/dTP)*(BallR*2.0)

			ax := gx - cue.X
			ay := gy - cue.Y
			dCG := math.Hypot(ax, ay)
			if dCG < 1 {
				continue
			}
			// Cut angle alignment: dot between (cue->ghost) and (target->pocket)
			dot := (ax/dCG)*(-vx/dTP) + (ay/dCG)*(-vy/dTP)
			if dot < 0.22 {
				continue
			}

			score := dot*120.0 - dCG*0.08 - dTP*0.08 + float64(tb.Value)*3.0
			if !g.lineClear(cue.X, cue.Y, gx, gy, 0, idx) {
				score -= 90
			}
			if !g.lineClear(tb.X, tb.Y, pk.X, pk.Y, 0, idx) {
				score -= 80
			}
			if best == nil || score > best.score {
				pwr := clamp(0.32+(dCG+dTP)/1200.0, 0.35, 0.85)
				best = &candidate{
					angle: math.Atan2(ay, ax),
					power: pwr,
					score: score,
				}
			}
		}
	}

	var angle, power float64
	if best != nil && best.score > -20 {
		// Add slight realistic human jitter so the AI is fun to compete against.
		angle = best.angle + (rand.Float64()-0.5)*0.022
		power = best.power
	} else if len(targets) > 0 {
		// Safety / direct contact toward nearest target ball.
		tb := g.balls[targets[0]]
		angle = math.Atan2(tb.Y-cue.Y, tb.X-cue.X)
		power = 0.45
	} else {
		angle = 0
		power = 0.5
	}

	res, err := g.shoot(seat, angle, power, 0, 0)
	return res, err == nil, err
}

func (g *Match) botTargetIndices(seat int) []int {
	var out []int
	for i := 1; i < len(g.balls); i++ {
		b := g.balls[i]
		if b.Potted {
			continue
		}
		if g.mode == "8ball" {
			grp := g.groups[seat]
			if grp == 0 && b.Kind != "eight" {
				out = append(out, i)
			} else if grp == 1 && g.countGroupLeft(1) > 0 && b.Kind == "solid" {
				out = append(out, i)
			} else if grp == 2 && g.countGroupLeft(2) > 0 && b.Kind == "stripe" {
				out = append(out, i)
			} else if grp != 0 && g.countGroupLeft(grp) == 0 && b.Kind == "eight" {
				out = append(out, i)
			}
		} else if g.isSnookerTarget(b) {
			out = append(out, i)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return g.balls[out[i]].Value > g.balls[out[j]].Value
	})
	return out
}

func (g *Match) lineClear(x1, y1, x2, y2 float64, ignoreA, ignoreB int) bool {
	dx := x2 - x1
	dy := y2 - y1
	segLenSq := dx*dx + dy*dy
	if segLenSq < 1e-6 {
		return true
	}
	for i, b := range g.balls {
		if i == ignoreA || i == ignoreB || b.Potted {
			continue
		}
		t := ((b.X-x1)*dx + (b.Y-y1)*dy) / segLenSq
		if t <= 0.02 || t >= 0.98 {
			continue
		}
		px := x1 + t*dx
		py := y1 + t*dy
		if math.Hypot(b.X-px, b.Y-py) < BallR*2.05 {
			return false
		}
	}
	return true
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }
func round2(v float64) float64 { return math.Round(v*100) / 100 }
