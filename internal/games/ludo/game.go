package ludo

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"

	"classplay/internal/platform"
)

const (
	OuterTrackLen = 52
	RunwayEntry   = 50 // relPos 0..50 are on the 52-cell outer ring
	FinishPos     = 56 // relPos 51..55 are private runway, 56 = arrived at center goal
	PiecesPerSeat = 4
)

var (
	colorNames   = [4]string{"红方", "绿方", "黄方", "蓝方"}
	colorKeys    = [4]string{"red", "green", "yellow", "blue"}
	startOffsets = [4]int{0, 13, 26, 39}
	safeOuter    = map[int]bool{0: true, 13: true, 26: true, 39: true}
)

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "ludo",
		Name:        "飞行棋",
		Subtitle:    "2~4 人欢乐掷骰竞速（支持机器人补位）",
		Description: "掷出 5 或 6 即可起飞，掷出 6 奖励再掷一次；踩中同色格向前跳飞 4 格，撞击敌方送回基地，率先 4 架全员到达终点获胜！",
		Category:    "board",
		Kind:        platform.KindMultiplayer,
		ScoreMode:   platform.ScoreModeWins,
		ScoreUnit:   "胜",
		MinPlayers:  2,
		MaxPlayers:  4,
		SupportsBot: true,
		Tags:        []string{"2~4人联机", "欢乐派对", "AI补位"},
		Options: []platform.GameOptionSpec{
			{
				Key:     "takeoffRule",
				Label:   "起飞点数",
				Type:    "select",
				Default: "56",
				Choices: []platform.OptionChoice{
					{Label: "5 或 6 起飞（推荐·节奏快）", Value: "56"},
					{Label: "仅 6 起飞（经典规则）", Value: "6"},
				},
			},
		},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return 0, nil, errors.New("飞行棋为多人联机游戏")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, options map[string]any) (platform.MatchEngine, error) {
	if len(players) < 2 || len(players) > 4 {
		return nil, errors.New("飞行棋需要 2~4 位玩家")
	}
	seatColors := assignColors(len(players))
	pieces := make([][PiecesPerSeat]int, len(players))
	for i := range pieces {
		for j := range pieces[i] {
			pieces[i][j] = -1
		}
	}
	takeoff5 := true
	if options != nil {
		if v, ok := options["takeoffRule"].(string); ok && v == "6" {
			takeoff5 = false
		}
	}
	return &Match{
		players:      players,
		seatColors:   seatColors,
		pieces:       pieces,
		resigned:     make([]bool, len(players)),
		turn:         0,
		phase:        "roll",
		winnerSeat:   -1,
		takeoffOn5:   takeoff5,
		lastAction:   fmt.Sprintf("对局开始，轮到 %s（%s）掷骰子", players[0].Nickname, colorNames[seatColors[0]]),
		rollFn:       secureDieRoll,
	}, nil
}

func assignColors(n int) []int {
	switch n {
	case 2:
		return []int{0, 2} // Red vs Yellow (opposite corners)
	case 3:
		return []int{0, 1, 2}
	default:
		return []int{0, 1, 2, 3}
	}
}

type PlayerStateView struct {
	Seat       int    `json:"seat"`
	ColorIndex int    `json:"colorIndex"`
	ColorKey   string `json:"colorKey"`
	ColorName  string `json:"colorName"`
	Pieces     []int  `json:"pieces"`
	Finished   int    `json:"finished"`
	Resigned   bool   `json:"resigned"`
}

type StateView struct {
	Players        []PlayerStateView `json:"players"`
	Turn           int               `json:"turn"`
	Phase          string            `json:"phase"` // "roll" | "choose" | "finished"
	Dice           int               `json:"dice"`
	ConsecutiveSix int               `json:"consecutiveSix"`
	MovablePieces  []int             `json:"movablePieces"`
	LastAction     string            `json:"lastAction"`
	TakeoffOn5     bool              `json:"takeoffOn5"`
	Finished       bool              `json:"finished"`
	WinnerSeat     int               `json:"winnerSeat"`
}

type Match struct {
	players        []platform.SeatPlayer
	seatColors     []int
	pieces         [][PiecesPerSeat]int
	resigned       []bool
	turn           int
	phase          string
	dice           int
	consecutiveSix int
	movablePieces  []int
	lastAction     string
	takeoffOn5     bool
	finished       bool
	winnerSeat     int
	rollFn         func() int
}

func (g *Match) StateFor(_ int) any {
	pvs := make([]PlayerStateView, len(g.players))
	for i := range g.players {
		p := make([]int, PiecesPerSeat)
		fin := 0
		for j := 0; j < PiecesPerSeat; j++ {
			p[j] = g.pieces[i][j]
			if p[j] == FinishPos {
				fin++
			}
		}
		ci := g.seatColors[i]
		pvs[i] = PlayerStateView{
			Seat:       i,
			ColorIndex: ci,
			ColorKey:   colorKeys[ci],
			ColorName:  colorNames[ci],
			Pieces:     p,
			Finished:   fin,
			Resigned:   g.resigned[i],
		}
	}
	mov := make([]int, len(g.movablePieces))
	copy(mov, g.movablePieces)
	return StateView{
		Players:        pvs,
		Turn:           g.turn,
		Phase:          g.phase,
		Dice:           g.dice,
		ConsecutiveSix: g.consecutiveSix,
		MovablePieces:  mov,
		LastAction:     g.lastAction,
		TakeoffOn5:     g.takeoffOn5,
		Finished:       g.finished,
		WinnerSeat:     g.winnerSeat,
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
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你的回合")
	}
	switch actionType {
	case "roll":
		return g.rollDice(seat)
	case "move":
		var req struct {
			Piece int `json:"piece"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("棋子编号无效")
		}
		return g.movePiece(seat, req.Piece)
	default:
		return platform.ActionResult{WinnerSeat: -1}, fmt.Errorf("不支持的操作: %s", actionType)
	}
}

func (g *Match) rollDice(seat int) (platform.ActionResult, error) {
	if g.phase != "roll" {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("请先选择要移动的棋子")
	}
	d := g.rollFn()
	g.dice = d
	pName := g.players[seat].Nickname
	cName := colorNames[g.seatColors[seat]]

	if d == 6 {
		g.consecutiveSix++
		if g.consecutiveSix >= 3 {
			g.consecutiveSix = 0
			g.movablePieces = nil
			g.advanceTurn()
			g.lastAction = fmt.Sprintf("%s（%s）连续掷出 3 个 6，本回合跳过！", pName, cName)
			return platform.ActionResult{WinnerSeat: -1, Event: g.lastAction}, nil
		}
	} else {
		g.consecutiveSix = 0
	}

	movable := g.computeMovablePieces(seat, d)
	if len(movable) == 0 {
		g.movablePieces = nil
		g.consecutiveSix = 0
		g.advanceTurn()
		g.lastAction = fmt.Sprintf("%s（%s）掷出了 %d，暂无可移动棋子", pName, cName, d)
		return platform.ActionResult{WinnerSeat: -1}, nil
	}

	g.movablePieces = movable
	g.phase = "choose"
	g.lastAction = fmt.Sprintf("%s（%s）掷出了 %d，请选择要移动的飞机", pName, cName, d)
	return platform.ActionResult{WinnerSeat: -1}, nil
}

func (g *Match) movePiece(seat, pieceIdx int) (platform.ActionResult, error) {
	if g.phase != "choose" {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("请先掷骰子")
	}
	if pieceIdx < 0 || pieceIdx >= PiecesPerSeat {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("棋子编号越界")
	}
	valid := false
	for _, idx := range g.movablePieces {
		if idx == pieceIdx {
			valid = true
			break
		}
	}
	if !valid {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("该飞机当前不能移动")
	}

	pName := g.players[seat].Nickname
	cName := colorNames[g.seatColors[seat]]
	curPos := g.pieces[seat][pieceIdx]
	d := g.dice
	var notes []string

	if curPos == -1 {
		// Launch onto start square (relPos 0).
		g.pieces[seat][pieceIdx] = 0
		notes = append(notes, fmt.Sprintf("%d 号飞机顺利起飞", pieceIdx+1))
	} else {
		nextPos := curPos + d
		if nextPos > FinishPos {
			// Exact finish bounce-back.
			nextPos = FinishPos - (nextPos - FinishPos)
			notes = append(notes, "超出终点折返")
		}
		g.pieces[seat][pieceIdx] = nextPos

		// Check capture on initial landing if on outer ring.
		if bumped := g.captureEnemiesAt(seat, nextPos); len(bumped) > 0 {
			notes = append(notes, fmt.Sprintf("撞飞了 %s", bumped[0]))
		}

		// Classic same-color +4 jump on outer track (relPos > 0 and relPos+4 <= RunwayEntry).
		if nextPos > 0 && nextPos <= RunwayEntry-4 && nextPos%4 == 0 {
			jumped := nextPos + 4
			g.pieces[seat][pieceIdx] = jumped
			notes = append(notes, "触发同色跳飞 +4 格")
			if bumped := g.captureEnemiesAt(seat, jumped); len(bumped) > 0 {
				notes = append(notes, fmt.Sprintf("跳飞撞飞了 %s", bumped[0]))
			}
		}

		if g.pieces[seat][pieceIdx] == FinishPos {
			notes = append(notes, fmt.Sprintf("%d 号飞机抵达终点！", pieceIdx+1))
		}
	}

	// Victory check: all 4 planes arrived.
	arrived := 0
	for _, pos := range g.pieces[seat] {
		if pos == FinishPos {
			arrived++
		}
	}
	if arrived == PiecesPerSeat {
		g.finished = true
		g.phase = "finished"
		g.winnerSeat = seat
		g.movablePieces = nil
		summary := fmt.Sprintf("%s（%s）4 架飞机全部抵达终点，获得胜利！", pName, cName)
		g.lastAction = summary
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: seat,
			Summary:    summary,
		}, nil
	}

	g.movablePieces = nil
	g.phase = "roll"
	actionText := fmt.Sprintf("%s（%s）掷 %d", pName, cName, d)
	if len(notes) > 0 {
		for _, n := range notes {
			actionText += " · " + n
		}
	}

	if d == 6 {
		actionText += "（奖励再掷一次！）"
		g.lastAction = actionText
		return platform.ActionResult{WinnerSeat: -1}, nil
	}

	g.consecutiveSix = 0
	g.advanceTurn()
	g.lastAction = actionText
	return platform.ActionResult{WinnerSeat: -1}, nil
}

func (g *Match) captureEnemiesAt(seat, relPos int) []string {
	if relPos < 0 || relPos > RunwayEntry {
		return nil
	}
	outerIdx := g.outerIndex(seat, relPos)
	if safeOuter[outerIdx] {
		return nil
	}
	var bumped []string
	for other := range g.players {
		if other == seat {
			continue
		}
		for j := 0; j < PiecesPerSeat; j++ {
			otherRel := g.pieces[other][j]
			if otherRel >= 0 && otherRel <= RunwayEntry && g.outerIndex(other, otherRel) == outerIdx {
				g.pieces[other][j] = -1
				bumped = append(bumped, fmt.Sprintf("%s(%s)", g.players[other].Nickname, colorNames[g.seatColors[other]]))
			}
		}
	}
	return bumped
}

func (g *Match) outerIndex(seat, relPos int) int {
	return (startOffsets[g.seatColors[seat]] + relPos) % OuterTrackLen
}

func (g *Match) computeMovablePieces(seat, dice int) []int {
	var out []int
	for j := 0; j < PiecesPerSeat; j++ {
		pos := g.pieces[seat][j]
		if pos == FinishPos {
			continue
		}
		if pos == -1 {
			if dice == 6 || (g.takeoffOn5 && dice == 5) {
				out = append(out, j)
			}
			continue
		}
		out = append(out, j)
	}
	return out
}

func (g *Match) advanceTurn() {
	n := len(g.players)
	for step := 1; step <= n; step++ {
		next := (g.turn + step) % n
		if !g.resigned[next] {
			g.turn = next
			return
		}
	}
}

func (g *Match) HandleResign(seat int) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已经结束")
	}
	g.resigned[seat] = true
	active := -1
	activeCount := 0
	for i := range g.players {
		if !g.resigned[i] {
			active = i
			activeCount++
		}
	}
	if activeCount <= 1 {
		g.finished = true
		g.phase = "finished"
		g.winnerSeat = active
		g.movablePieces = nil
		winnerName := ""
		if active >= 0 {
			winnerName = g.players[active].Nickname
		}
		summary := fmt.Sprintf("%s 退出对局，%s 获胜！", g.players[seat].Nickname, winnerName)
		g.lastAction = summary
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: active,
			Summary:    summary,
		}, nil
	}
	if g.turn == seat {
		g.phase = "roll"
		g.movablePieces = nil
		g.consecutiveSix = 0
		g.advanceTurn()
	}
	g.lastAction = fmt.Sprintf("%s 放弃了本局", g.players[seat].Nickname)
	return platform.ActionResult{WinnerSeat: -1, Event: g.lastAction}, nil
}

func (g *Match) RunBotStep(seat int) (platform.ActionResult, bool, error) {
	if g.finished || seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, false, nil
	}
	if g.phase == "roll" {
		res, err := g.rollDice(seat)
		return res, err == nil, err
	}
	if g.phase == "choose" && len(g.movablePieces) > 0 {
		bestPiece := g.pickBestBotPiece(seat)
		res, err := g.movePiece(seat, bestPiece)
		return res, err == nil, err
	}
	return platform.ActionResult{WinnerSeat: -1}, false, nil
}

func (g *Match) pickBestBotPiece(seat int) int {
	bestIdx := g.movablePieces[0]
	bestScore := -1000
	for _, idx := range g.movablePieces {
		pos := g.pieces[seat][idx]
		score := 0
		if pos == -1 {
			score = 65 // Encourage getting planes out of hangar
		} else {
			next := pos + g.dice
			if next > FinishPos {
				next = FinishPos - (next - FinishPos)
			}
			if next == FinishPos {
				score = 200 // Highest priority: finish plane
			} else {
				if next > 0 && next <= RunwayEntry-4 && next%4 == 0 {
					score += 45 // Same-color jump
					next += 4
				}
				if next <= RunwayEntry && g.wouldCapture(seat, next) {
					score += 120
				}
				if next > RunwayEntry {
					score += 80 // Enter safe home stretch
				}
				score += next
			}
		}
		if score > bestScore {
			bestScore = score
			bestIdx = idx
		}
	}
	return bestIdx
}

func (g *Match) wouldCapture(seat, relPos int) bool {
	outerIdx := g.outerIndex(seat, relPos)
	if safeOuter[outerIdx] {
		return false
	}
	for other := range g.players {
		if other == seat {
			continue
		}
		for j := 0; j < PiecesPerSeat; j++ {
			otherRel := g.pieces[other][j]
			if otherRel >= 0 && otherRel <= RunwayEntry && g.outerIndex(other, otherRel) == outerIdx {
				return true
			}
		}
	}
	return false
}

func secureDieRoll() int {
	n, err := rand.Int(rand.Reader, big.NewInt(6))
	if err != nil {
		return 1
	}
	return int(n.Int64()) + 1
}
