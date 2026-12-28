package snooker

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand"
	"sort"
	"time"

	"classplay/internal/platform"
)

const (
	TableW     = 900.0
	TableH     = 450.0
	BallR      = 11.5
	BaulkX     = 195.0
	DRadius    = 75.0
	CenterY    = TableH / 2.0
	CornerPR   = 23.5
	MiddlePR   = 22.0
	KnuckleR   = 5.5
	MaxSimStep = 1200 // 10 seconds at 120Hz
	MaxFrames  = 600  // 10 seconds at 60Hz
	SimDT      = 1.0 / 120.0
)

type pocket struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	R float64 `json:"r"`
}

type knuckle struct {
	X float64
	Y float64
	R float64
}

var pockets = []pocket{
	{X: 3, Y: 3, R: CornerPR},
	{X: TableW / 2, Y: -3, R: MiddlePR},
	{X: TableW - 3, Y: 3, R: CornerPR},
	{X: 3, Y: TableH - 3, R: CornerPR},
	{X: TableW / 2, Y: TableH + 3, R: MiddlePR},
	{X: TableW - 3, Y: TableH - 3, R: CornerPR},
}

// 12 flush cushion-nose knuckles flanking the 6 pocket jaws so near-misses realistically rattle!
var pocketKnuckles = []knuckle{
	// Top-left corner
	{X: 35, Y: -KnuckleR, R: KnuckleR},
	{X: -KnuckleR, Y: 35, R: KnuckleR},
	// Top-middle
	{X: TableW/2 - 27, Y: -KnuckleR, R: KnuckleR},
	{X: TableW/2 + 27, Y: -KnuckleR, R: KnuckleR},
	// Top-right corner
	{X: TableW - 35, Y: -KnuckleR, R: KnuckleR},
	{X: TableW + KnuckleR, Y: 35, R: KnuckleR},
	// Bottom-left corner
	{X: 35, Y: TableH + KnuckleR, R: KnuckleR},
	{X: -KnuckleR, Y: TableH - 35, R: KnuckleR},
	// Bottom-middle
	{X: TableW/2 - 27, Y: TableH + KnuckleR, R: KnuckleR},
	{X: TableW/2 + 27, Y: TableH + KnuckleR, R: KnuckleR},
	// Bottom-right corner
	{X: TableW - 35, Y: TableH + KnuckleR, R: KnuckleR},
	{X: TableW + KnuckleR, Y: TableH - 35, R: KnuckleR},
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
		lastStepKind: "opening",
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

// ShotReplay carries compact 60Hz keyframes for smooth interpolated client animation.
type ShotReplay struct {
	Seq         int            `json:"seq"`
	ShooterSeat int            `json:"shooterSeat"`
	ShooterName string         `json:"shooterName,omitempty"`
	IsBot       bool           `json:"isBot,omitempty"`
	Angle       float64        `json:"angle"`
	Power       float64        `json:"power"`
	SpinX       float64        `json:"spinX"`
	SpinY       float64        `json:"spinY"`
	Frames      [][][3]float64 `json:"frames"` // each frame: list of [ballId, x, y] (only active/on-table balls)
	Events      []ShotEvent    `json:"events,omitempty"`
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
	lastStepKind string // "opening" | "place_cue" | "shot"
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
	g.lastStepKind = "place_cue"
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
	sim.replay.ShooterSeat = seat
	sim.replay.ShooterName = g.players[seat].Nickname
	sim.replay.IsBot = g.players[seat].IsBot
	g.lastShot = &sim.replay
	g.lastStepKind = "shot"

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

func inTopBottomMouth(x float64) bool {
	if x < 35 || x > TableW-35 {
		return true
	}
	return math.Abs(x-TableW/2) < 27
}

func inLeftRightMouth(y float64) bool {
	return y < 35 || y > TableH-35
}

func (g *Match) simulateShot(angle, power, spinX, spinY float64) simOutcome {
	speed := 155.0 + power*1120.0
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

	// Realistic longitudinal follow/draw spin stored as latent velocity transferred via cloth friction after first impact.
	cueSpinVX := dirX * spinY * speed * 0.68
	cueSpinVY := dirY * spinY * speed * 0.68
	cueHasHit := false
	sideSpin := spinX

	const (
		restitutionBall = 0.945
		restitutionRail = 0.83
		rollingDecel    = 148.0 // smooth linear baize rolling deceleration (px/s^2)
		velDamp         = 0.9993
		spinGripAccel   = 560.0 // smooth angular-to-linear spin conversion on cloth
		stopThreshold   = 2.6
	)

	recordFrame := func(force bool) {
		if !force && len(out.replay.Frames) >= MaxFrames-1 {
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
	recordFrame(true)

	potBall := func(i int, frameIdx int) {
		b := &g.balls[i]
		b.Potted = true
		b.VX = 0
		b.VY = 0
		if i == 0 {
			out.cueScratched = true
			cueSpinVX = 0
			cueSpinVY = 0
		} else {
			out.pottedIdxs = append(out.pottedIdxs, i)
		}
		out.replay.Events = append(out.replay.Events, ShotEvent{
			Frame:  frameIdx,
			Kind:   "pot",
			BallID: b.ID,
		})
	}

	for step := 1; step <= MaxSimStep; step++ {
		frameIdx := len(out.replay.Frames)

		// 1. Advance positions, check pocket drops, cushion jaws, and straight rails
		for i := range g.balls {
			b := &g.balls[i]
			if b.Potted {
				continue
			}
			b.X += b.VX * SimDT
			b.Y += b.VY * SimDT

			// Pocket drop check
			dropped := false
			for _, pk := range pockets {
				if math.Hypot(b.X-pk.X, b.Y-pk.Y) < pk.R {
					potBall(i, frameIdx)
					dropped = true
					break
				}
			}
			if dropped {
				continue
			}

			hitRail := false
			// Rounded cushion-nose jaw bumpers (enables authentic pocket rattles)
			for _, kn := range pocketKnuckles {
				dx := b.X - kn.X
				dy := b.Y - kn.Y
				minD := BallR + kn.R
				distSq := dx*dx + dy*dy
				if distSq < minD*minD && distSq > 1e-9 {
					dist := math.Sqrt(distSq)
					nx := dx / dist
					ny := dy / dist
					b.X = kn.X + nx*minD
					b.Y = kn.Y + ny*minD
					vn := b.VX*nx + b.VY*ny
					if vn < 0 {
						b.VX -= (1.0 + restitutionRail) * vn * nx
						b.VY -= (1.0 + restitutionRail) * vn * ny
						hitRail = true
					}
				}
			}

			// Straight cushion bounce (only outside pocket mouths so balls glide cleanly into pockets)
			if !inLeftRightMouth(b.Y) {
				if b.X < BallR {
					b.X = BallR
					b.VX = math.Abs(b.VX) * restitutionRail
					if i == 0 && math.Abs(sideSpin) > 0.05 {
						b.VY += sideSpin * math.Abs(b.VX) * 0.25
						sideSpin *= 0.45
					}
					hitRail = true
				} else if b.X > TableW-BallR {
					b.X = TableW - BallR
					b.VX = -math.Abs(b.VX) * restitutionRail
					if i == 0 && math.Abs(sideSpin) > 0.05 {
						b.VY -= sideSpin * math.Abs(b.VX) * 0.25
						sideSpin *= 0.45
					}
					hitRail = true
				}
			} else if b.X < 0 || b.X > TableW {
				potBall(i, frameIdx)
				continue
			}

			if !inTopBottomMouth(b.X) {
				if b.Y < BallR {
					b.Y = BallR
					b.VY = math.Abs(b.VY) * restitutionRail
					if i == 0 && math.Abs(sideSpin) > 0.05 {
						b.VX -= sideSpin * math.Abs(b.VY) * 0.25
						sideSpin *= 0.45
					}
					hitRail = true
				} else if b.Y > TableH-BallR {
					b.Y = TableH - BallR
					b.VY = -math.Abs(b.VY) * restitutionRail
					if i == 0 && math.Abs(sideSpin) > 0.05 {
						b.VX += sideSpin * math.Abs(b.VY) * 0.25
						sideSpin *= 0.45
					}
					hitRail = true
				}
			} else if b.Y < 0 || b.Y > TableH {
				potBall(i, frameIdx)
				continue
			}

			if hitRail {
				if i == 0 {
					// Rail rebound damps excess follow/draw spin naturally.
					cueSpinVX *= 0.45
					cueSpinVY *= 0.45
				}
				spd := math.Hypot(b.VX, b.VY)
				if spd > 35 && len(out.replay.Events) < 80 {
					out.replay.Events = append(out.replay.Events, ShotEvent{
						Frame:     frameIdx,
						Kind:      "rail",
						Intensity: round2(clamp(spd/850.0, 0.12, 1.0)),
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

				if i == 0 {
					if out.firstHitIdx == -1 {
						out.firstHitIdx = j
					}
					if !cueHasHit {
						cueHasHit = true
						// Scale follow/draw transfer by fullness of hit (full-ball contact retains full spin effect).
						hitFullness := clamp(math.Abs(velAlongNormal)/math.Max(speed, 100.0), 0.25, 1.0)
						cueSpinVX *= hitFullness
						cueSpinVY *= hitFullness
					} else {
						cueSpinVX *= 0.35
						cueSpinVY *= 0.35
					}
				}

				imp := -(1.0 + restitutionBall) * velAlongNormal / 2.0
				g.balls[i].VX -= imp * nx
				g.balls[i].VY -= imp * ny
				g.balls[j].VX += imp * nx
				g.balls[j].VY += imp * ny

				if imp > 22 && len(out.replay.Events) < 80 {
					out.replay.Events = append(out.replay.Events, ShotEvent{
						Frame:     frameIdx,
						Kind:      "hit",
						Intensity: round2(clamp(imp/850.0, 0.1, 1.0)),
					})
				}
			}
		}

		// 3. Apply smooth cue-ball follow/draw spin grip on cloth
		spinActive := false
		if !g.balls[0].Potted {
			spinMag := math.Hypot(cueSpinVX, cueSpinVY)
			if !cueHasHit {
				// Spin gradually decays toward natural roll across long travel before contact.
				cueSpinVX *= 0.9975
				cueSpinVY *= 0.9975
			} else if spinMag > 3.0 {
				dv := math.Min(spinMag, spinGripAccel*SimDT)
				ux := cueSpinVX / spinMag
				uy := cueSpinVY / spinMag
				g.balls[0].VX += ux * dv
				g.balls[0].VY += uy * dv
				rem := math.Max(0, spinMag-dv*1.15)
				cueSpinVX = ux * rem
				cueSpinVY = uy * rem
				if rem > 3.0 {
					spinActive = true
				}
			} else {
				cueSpinVX = 0
				cueSpinVY = 0
			}
		}

		// 4. Apply realistic baize cloth rolling friction & check global rest
		moving := spinActive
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
				newSpd := spd - rollingDecel*SimDT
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
			recordFrame(false)
		}
		if !moving {
			recordFrame(true)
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

// NextBotDelay paces the AI realistically so players always see the full previous shot roll to a stop
// plus a natural human observation pause before the AI lines up its next shot.
func (g *Match) NextBotDelay() time.Duration {
	switch g.lastStepKind {
	case "place_cue":
		return 1600 * time.Millisecond
	case "shot":
		var replayMs float64
		cueMs := 420.0
		if g.lastShot != nil {
			replayMs = float64(len(g.lastShot.Frames)) * (1000.0 / 60.0)
			if g.lastShot.IsBot {
				cueMs = 1250.0 // includes opponent/AI cue aim & pullback animation
			}
		}
		thinkMs := 1500.0
		total := time.Duration(replayMs+cueMs+thinkMs) * time.Millisecond
		if total < 2200*time.Millisecond {
			total = 2200 * time.Millisecond
		}
		if total > 13500*time.Millisecond {
			total = 13500 * time.Millisecond
		}
		return total
	default:
		return 1600 * time.Millisecond
	}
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
				pwr := clamp(0.24+(dCG+dTP)/1350.0, 0.28, 0.78)
				best = &candidate{
					angle: math.Atan2(ay, ax),
					power: pwr,
					score: score,
				}
			}
		}
	}

	var angle, power, spinY float64
	if best != nil && best.score > -20 {
		// Add slight realistic human jitter so the AI is fun to compete against.
		angle = best.angle + (rand.Float64()-0.5)*0.022
		power = best.power
		spinY = (rand.Float64() - 0.45) * 0.35
	} else if len(targets) > 0 {
		angle, power = g.botSafetyShot(cue, targets)
	} else {
		angle = 0
		power = 0.42
	}

	res, err := g.shoot(seat, angle, power, 0, spinY)
	return res, err == nil, err
}

// botSafetyShot finds a legal, unblocked contact path to a target ball (including slight edge grazes
// and 1-cushion escapes when snookered) so the AI doesn't recklessly smash into blocking color balls.
func (g *Match) botSafetyShot(cue Ball, targets []int) (float64, float64) {
	// 1. Direct or edge-graze unblocked contact to the nearest reachable target ball.
	bestAngle := 0.0
	bestPower := 0.38
	bestDist := math.MaxFloat64
	found := false

	for _, idx := range targets {
		tb := g.balls[idx]
		dx := tb.X - cue.X
		dy := tb.Y - cue.Y
		dist := math.Hypot(dx, dy)
		if dist < 1 {
			continue
		}
		px := -dy / dist
		py := dx / dist
		// Try direct center first, then slight left/right edge touches to slip past blocking colors.
		for _, offset := range []float64{0, BallR * 0.85, -BallR * 0.85, BallR * 1.45, -BallR * 1.45} {
			ax := tb.X + px*offset
			ay := tb.Y + py*offset
			if ax < BallR || ax > TableW-BallR || ay < BallR || ay > TableH-BallR {
				continue
			}
			if g.lineClear(cue.X, cue.Y, ax, ay, 0, idx) {
				if dist < bestDist {
					bestDist = dist
					bestAngle = math.Atan2(ay-cue.Y, ax-cue.X)
					bestPower = clamp(0.22+dist/1450.0, 0.25, 0.52)
					found = true
				}
				break
			}
		}
	}
	if found {
		return bestAngle, bestPower
	}

	// 2. Snookered! Try a 1-cushion escape off top/bottom/left/right rails.
	type railMirror struct {
		wallX, wallY float64
		vertical     bool
	}
	mirrors := []railMirror{
		{wallY: BallR, vertical: false},
		{wallY: TableH - BallR, vertical: false},
		{wallX: BallR, vertical: true},
		{wallX: TableW - BallR, vertical: true},
	}
	for _, idx := range targets {
		tb := g.balls[idx]
		for _, m := range mirrors {
			var bx, by float64
			if m.vertical {
				mx := 2*m.wallX - tb.X
				if math.Abs(mx-cue.X) < 1e-6 {
					continue
				}
				t := (m.wallX - cue.X) / (mx - cue.X)
				if t <= 0.05 || t >= 0.95 {
					continue
				}
				bx = m.wallX
				by = cue.Y + t*(tb.Y-cue.Y)
				if by < 36 || by > TableH-36 {
					continue
				}
			} else {
				my := 2*m.wallY - tb.Y
				if math.Abs(my-cue.Y) < 1e-6 {
					continue
				}
				t := (m.wallY - cue.Y) / (my - cue.Y)
				if t <= 0.05 || t >= 0.95 {
					continue
				}
				by = m.wallY
				bx = cue.X + t*(tb.X-cue.X)
				if bx < 36 || bx > TableW-36 || math.Abs(bx-TableW/2) < 28 {
					continue
				}
			}
			if g.lineClear(cue.X, cue.Y, bx, by, 0, idx) && g.lineClear(bx, by, tb.X, tb.Y, 0, idx) {
				totalDist := math.Hypot(bx-cue.X, by-cue.Y) + math.Hypot(tb.X-bx, tb.Y-by)
				return math.Atan2(by-cue.Y, bx-cue.X), clamp(0.30+totalDist/1500.0, 0.34, 0.68)
			}
		}
	}

	// Fallback toward nearest target
	tb := g.balls[targets[0]]
	return math.Atan2(tb.Y-cue.Y, tb.X-cue.X), 0.42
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
