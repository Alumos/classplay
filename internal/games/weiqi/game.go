package weiqi

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"classplay/internal/platform"
)

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "weiqi",
		Name:        "围棋",
		Subtitle:    "9×9 课堂快棋 / 13×13 / 19×19 手谈",
		Description: "支持提子、打劫禁全同、禁着点校验与双停终局中国规则自动数子。默认 9×9 路棋盘，非常适合课间快速对局！",
		Category:    "board",
		Kind:        platform.KindMultiplayer,
		ScoreMode:   platform.ScoreModeWins,
		ScoreUnit:   "胜",
		MinPlayers:  2,
		MaxPlayers:  2,
		SupportsBot: true,
		Tags:        []string{"双人联机", "棋类", "9×9快棋"},
		Options: []platform.GameOptionSpec{
			{
				Key:     "boardSize",
				Label:   "棋盘路数",
				Type:    "select",
				Default: 9,
				Choices: []platform.OptionChoice{
					{Label: "9×9 课堂快棋（推荐）", Value: 9},
					{Label: "13×13 标准中盘", Value: 13},
					{Label: "19×19 完整大盘", Value: 19},
				},
			},
		},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return 0, nil, errors.New("围棋为联机对弈游戏")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, options map[string]any) (platform.MatchEngine, error) {
	if len(players) != 2 {
		return nil, errors.New("围棋需要 2 位玩家")
	}
	size := 9
	if options != nil {
		switch v := options["boardSize"].(type) {
		case float64:
			size = int(v)
		case int:
			size = v
		}
	}
	if size != 9 && size != 13 && size != 19 {
		size = 9
	}
	komi := 7.5
	if size == 9 {
		komi = 5.5
	}
	return &Match{
		players:       players,
		size:          size,
		komi:          komi,
		board:         newBoard(size),
		turn:          0, // 0=Black (1), 1=White (2)
		winnerSeat:    -1,
		undoRequester: -1,
	}, nil
}

type Move struct {
	Row      int  `json:"row"`
	Col      int  `json:"col"`
	Pass     bool `json:"pass"`
	Stone    int  `json:"stone"`
	Seat     int  `json:"seat"`
	Captured int  `json:"captured"`
}

type ScoreSummary struct {
	BlackStones    int     `json:"blackStones"`
	BlackTerritory int     `json:"blackTerritory"`
	BlackTotal     float64 `json:"blackTotal"`
	WhiteStones    int     `json:"whiteStones"`
	WhiteTerritory int     `json:"whiteTerritory"`
	WhiteKomi      float64 `json:"whiteKomi"`
	WhiteTotal     float64 `json:"whiteTotal"`
	WinnerSeat     int     `json:"winnerSeat"`
	Margin         float64 `json:"margin"`
}

type snapshot struct {
	board            [][]int
	turn             int
	captures         [2]int
	consecutivePass  int
	prevBoardHash    string
	move             Move
}

type StateView struct {
	BoardSize       int           `json:"boardSize"`
	Board           [][]int       `json:"board"`
	Turn            int           `json:"turn"`
	Captures        [2]int        `json:"captures"` // index 0 = stones captured BY black, 1 = BY white
	MoveCount       int           `json:"moveCount"`
	ConsecutivePass int           `json:"consecutivePass"`
	LastMove        *Move         `json:"lastMove,omitempty"`
	Komi            float64       `json:"komi"`
	Estimate        ScoreSummary  `json:"estimate"`
	Territory       [][]int       `json:"territory,omitempty"` // populated when finished
	Finished        bool          `json:"finished"`
	WinnerSeat      int           `json:"winnerSeat"`
	UndoRequester   int           `json:"undoRequester"`
}

type Match struct {
	players         []platform.SeatPlayer
	size            int
	komi            float64
	board           [][]int
	turn            int
	captures        [2]int
	consecutivePass int
	prevBoardHash   string // simple Ko protection (board state before last move)
	history         []snapshot
	finished        bool
	winnerSeat      int
	finalTerritory  [][]int
	undoRequester   int
}

func (g *Match) StateFor(_ int) any {
	est, terr := g.evaluateScore()
	var last *Move
	if len(g.history) > 0 {
		m := g.history[len(g.history)-1].move
		last = &m
	}
	var finalTerr [][]int
	if g.finished {
		if g.finalTerritory != nil {
			finalTerr = cloneBoard(g.finalTerritory)
		} else {
			finalTerr = terr
		}
	}
	return StateView{
		BoardSize:       g.size,
		Board:           cloneBoard(g.board),
		Turn:            g.turn,
		Captures:        g.captures,
		MoveCount:       len(g.history),
		ConsecutivePass: g.consecutivePass,
		LastMove:        last,
		Komi:            g.komi,
		Estimate:        est,
		Territory:       finalTerr,
		Finished:        g.finished,
		WinnerSeat:      g.winnerSeat,
		UndoRequester:   g.undoRequester,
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

	switch actionType {
	case "place":
		var req struct {
			Row int `json:"row"`
			Col int `json:"col"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("落子参数无效")
		}
		return g.placeStone(seat, req.Row, req.Col)

	case "pass":
		return g.passTurn(seat)

	case "undo_request":
		if len(g.history) == 0 {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前尚未落子")
		}
		other := 1 - seat
		if g.players[other].IsBot {
			steps := 1
			if g.history[len(g.history)-1].move.Seat == other && len(g.history) >= 2 {
				steps = 2
			}
			for i := 0; i < steps && len(g.history) > 0; i++ {
				g.popSnapshot()
			}
			g.undoRequester = -1
			return platform.ActionResult{WinnerSeat: -1, Event: fmt.Sprintf("%s 悔棋了一步", g.players[seat].Nickname)}, nil
		}
		if g.undoRequester != -1 {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("已有待处理的悔棋请求")
		}
		g.undoRequester = seat
		return platform.ActionResult{WinnerSeat: -1, Event: fmt.Sprintf("%s 请求悔棋", g.players[seat].Nickname)}, nil

	case "undo_accept":
		if g.undoRequester == -1 || g.undoRequester == seat {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("没有来自对方的悔棋请求")
		}
		reqSeat := g.undoRequester
		for len(g.history) > 0 {
			lastSeat := g.history[len(g.history)-1].move.Seat
			g.popSnapshot()
			if lastSeat == reqSeat {
				break
			}
		}
		g.undoRequester = -1
		return platform.ActionResult{WinnerSeat: -1, Event: fmt.Sprintf("对方同意了 %s 的悔棋请求", g.players[reqSeat].Nickname)}, nil

	case "undo_reject":
		if g.undoRequester == -1 || g.undoRequester == seat {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("没有来自对方的悔棋请求")
		}
		g.undoRequester = -1
		return platform.ActionResult{WinnerSeat: -1, Event: "对方拒绝了悔棋请求"}, nil

	default:
		return platform.ActionResult{WinnerSeat: -1}, fmt.Errorf("不支持的操作: %s", actionType)
	}
}

func (g *Match) popSnapshot() {
	last := g.history[len(g.history)-1]
	g.board = last.board
	g.turn = last.turn
	g.captures = last.captures
	g.consecutivePass = last.consecutivePass
	g.prevBoardHash = last.prevBoardHash
	g.history = g.history[:len(g.history)-1]
}

func (g *Match) placeStone(seat, row, col int) (platform.ActionResult, error) {
	if seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你落子")
	}
	if row < 0 || row >= g.size || col < 0 || col >= g.size {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("落子位置越界")
	}
	if g.board[row][col] != 0 {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("该交叉点已有棋子")
	}

	nextBoard, captured, err := g.simulatePlace(row, col, seat+1)
	if err != nil {
		return platform.ActionResult{WinnerSeat: -1}, err
	}

	currentHash := boardHash(g.board)
	move := Move{Row: row, Col: col, Stone: seat + 1, Seat: seat, Captured: captured}
	g.history = append(g.history, snapshot{
		board:           cloneBoard(g.board),
		turn:            g.turn,
		captures:        g.captures,
		consecutivePass: g.consecutivePass,
		prevBoardHash:   g.prevBoardHash,
		move:            move,
	})

	g.prevBoardHash = currentHash
	g.board = nextBoard
	g.captures[seat] += captured
	g.consecutivePass = 0
	g.turn = 1 - g.turn
	g.undoRequester = -1

	var event string
	if captured > 0 {
		event = fmt.Sprintf("%s 提掉对方 %d 子", g.players[seat].Nickname, captured)
	}
	return platform.ActionResult{WinnerSeat: -1, Event: event}, nil
}

func (g *Match) simulatePlace(row, col, stone int) ([][]int, int, error) {
	opp := 3 - stone
	next := cloneBoard(g.board)
	next[row][col] = stone

	captured := 0
	for _, nb := range g.neighbors(row, col) {
		if next[nb[0]][nb[1]] == opp {
			group, libs := collectGroup(next, nb[0], nb[1])
			if libs == 0 {
				for _, pt := range group {
					next[pt[0]][pt[1]] = 0
					captured++
				}
			}
		}
	}

	// Suicide rule: own group must have at least 1 liberty after captures.
	_, myLibs := collectGroup(next, row, col)
	if myLibs == 0 {
		return nil, 0, errors.New("禁着点：落子后无气且不能提子")
	}

	// Simple Ko rule: cannot recreate the exact board state immediately preceding the opponent's move.
	if g.prevBoardHash != "" && boardHash(next) == g.prevBoardHash {
		return nil, 0, errors.New("打劫禁全同：不能立即提回，请先寻劫材")
	}

	return next, captured, nil
}

func (g *Match) passTurn(seat int) (platform.ActionResult, error) {
	if seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你操作")
	}
	currentHash := boardHash(g.board)
	move := Move{Row: -1, Col: -1, Pass: true, Stone: seat + 1, Seat: seat}
	g.history = append(g.history, snapshot{
		board:           cloneBoard(g.board),
		turn:            g.turn,
		captures:        g.captures,
		consecutivePass: g.consecutivePass,
		prevBoardHash:   g.prevBoardHash,
		move:            move,
	})
	g.prevBoardHash = currentHash
	g.consecutivePass++
	g.undoRequester = -1

	if g.consecutivePass >= 2 {
		est, terr := g.evaluateScore()
		g.finished = true
		g.winnerSeat = est.WinnerSeat
		g.finalTerritory = terr
		winColor := "黑方"
		if est.WinnerSeat == 1 {
			winColor = "白方"
		}
		summary := fmt.Sprintf(
			"双方连续停一手终局！中国规则数子：黑 %.1f vs 白 %.1f（含贴目 %.1f），%s（%s）胜 %.1f 目",
			est.BlackTotal, est.WhiteTotal, est.WhiteKomi,
			g.players[est.WinnerSeat].Nickname, winColor, est.Margin,
		)
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: est.WinnerSeat,
			Summary:    summary,
		}, nil
	}

	g.turn = 1 - g.turn
	return platform.ActionResult{
		WinnerSeat: -1,
		Event:      fmt.Sprintf("%s 选择停一手（Pass），若对方也停一手将立即数子终局", g.players[seat].Nickname),
	}, nil
}

func (g *Match) HandleResign(seat int) (platform.ActionResult, error) {
	if g.finished {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("本局已经结束")
	}
	winner := 1 - seat
	g.finished = true
	g.winnerSeat = winner
	return platform.ActionResult{
		Finished:   true,
		WinnerSeat: winner,
		Summary:    fmt.Sprintf("%s 中盘认输，%s 获胜！", g.players[seat].Nickname, g.players[winner].Nickname),
	}, nil
}

func (g *Match) RunBotStep(seat int) (platform.ActionResult, bool, error) {
	if g.finished || seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, false, nil
	}
	// If human passed and board is fairly full, bot also passes to conclude cleanly.
	if g.consecutivePass == 1 && len(g.history) >= g.size*g.size/3 {
		res, err := g.passTurn(seat)
		return res, err == nil, err
	}

	myStone := seat + 1
	oppStone := 3 - myStone
	bestR, bestC := -1, -1
	bestScore := -10000

	for r := 0; r < g.size; r++ {
		for c := 0; c < g.size; c++ {
			if g.board[r][c] != 0 {
				continue
			}
			// Avoid filling own true eye.
			if g.isLikelyOwnEye(r, c, myStone) {
				continue
			}
			next, captured, err := g.simulatePlace(r, c, myStone)
			if err != nil {
				continue
			}
			score := captured * 120
			_, myLibs := collectGroup(next, r, c)
			if myLibs == 1 && captured == 0 {
				score -= 90 // Avoid self-atari
			} else {
				score += myLibs * 6
			}
			// Bonus for putting opponent groups into atari or contacting stones.
			for _, nb := range g.neighbors(r, c) {
				if next[nb[0]][nb[1]] == oppStone {
					_, oppLibs := collectGroup(next, nb[0], nb[1])
					if oppLibs == 1 {
						score += 65
					} else {
						score += 12
					}
				} else if next[nb[0]][nb[1]] == myStone {
					score += 5
				}
			}
			// Slight opening preference toward 3rd/4th line & center.
			centerDist := absInt(r-g.size/2) + absInt(c-g.size/2)
			score += (g.size - centerDist)
			if r == 0 || r == g.size-1 || c == 0 || c == g.size-1 {
				score -= 10
			}
			if score > bestScore {
				bestScore = score
				bestR, bestC = r, c
			}
		}
	}

	if bestR == -1 || bestScore < -40 {
		res, err := g.passTurn(seat)
		return res, err == nil, err
	}
	res, err := g.placeStone(seat, bestR, bestC)
	return res, err == nil, err
}

func (g *Match) isLikelyOwnEye(row, col, stone int) bool {
	for _, nb := range g.neighbors(row, col) {
		if g.board[nb[0]][nb[1]] != stone {
			return false
		}
	}
	return true
}

// evaluateScore computes Chinese area scoring: stones + enclosed empty intersections (+ komi for White).
func (g *Match) evaluateScore() (ScoreSummary, [][]int) {
	terr := newBoard(g.size)
	visited := make([][]bool, g.size)
	for i := range visited {
		visited[i] = make([]bool, g.size)
	}

	var blackStones, whiteStones, blackTerr, whiteTerr int
	for r := 0; r < g.size; r++ {
		for c := 0; c < g.size; c++ {
			switch g.board[r][c] {
			case 1:
				blackStones++
			case 2:
				whiteStones++
			case 0:
				if visited[r][c] {
					continue
				}
				region, touchesBlack, touchesWhite := g.floodEmpty(r, c, visited)
				if touchesBlack && !touchesWhite {
					blackTerr += len(region)
					for _, pt := range region {
						terr[pt[0]][pt[1]] = 1
					}
				} else if touchesWhite && !touchesBlack {
					whiteTerr += len(region)
					for _, pt := range region {
						terr[pt[0]][pt[1]] = 2
					}
				}
			}
		}
	}

	blackTotal := float64(blackStones + blackTerr)
	whiteTotal := float64(whiteStones+whiteTerr) + g.komi
	winner := 0
	margin := blackTotal - whiteTotal
	if whiteTotal > blackTotal {
		winner = 1
		margin = whiteTotal - blackTotal
	}
	return ScoreSummary{
		BlackStones:    blackStones,
		BlackTerritory: blackTerr,
		BlackTotal:     blackTotal,
		WhiteStones:    whiteStones,
		WhiteTerritory: whiteTerr,
		WhiteKomi:      g.komi,
		WhiteTotal:     whiteTotal,
		WinnerSeat:     winner,
		Margin:         margin,
	}, terr
}

func (g *Match) floodEmpty(startR, startC int, visited [][]bool) ([][2]int, bool, bool) {
	queue := [][2]int{{startR, startC}}
	visited[startR][startC] = true
	var region [][2]int
	var touchesBlack, touchesWhite bool

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		region = append(region, cur)
		for _, nb := range g.neighbors(cur[0], cur[1]) {
			v := g.board[nb[0]][nb[1]]
			if v == 1 {
				touchesBlack = true
			} else if v == 2 {
				touchesWhite = true
			} else if !visited[nb[0]][nb[1]] {
				visited[nb[0]][nb[1]] = true
				queue = append(queue, nb)
			}
		}
	}
	return region, touchesBlack, touchesWhite
}

func (g *Match) neighbors(r, c int) [][2]int {
	var out [][2]int
	if r > 0 {
		out = append(out, [2]int{r - 1, c})
	}
	if r+1 < g.size {
		out = append(out, [2]int{r + 1, c})
	}
	if c > 0 {
		out = append(out, [2]int{r, c - 1})
	}
	if c+1 < g.size {
		out = append(out, [2]int{r, c + 1})
	}
	return out
}

func collectGroup(board [][]int, startR, startC int) ([][2]int, int) {
	size := len(board)
	stone := board[startR][startC]
	visited := make(map[[2]int]bool)
	libs := make(map[[2]int]bool)
	queue := [][2]int{{startR, startC}}
	visited[[2]int{startR, startC}] = true
	var group [][2]int

	dirs := [4][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		group = append(group, cur)
		for _, d := range dirs {
			nr, nc := cur[0]+d[0], cur[1]+d[1]
			if nr < 0 || nr >= size || nc < 0 || nc >= size {
				continue
			}
			pt := [2]int{nr, nc}
			if board[nr][nc] == 0 {
				libs[pt] = true
			} else if board[nr][nc] == stone && !visited[pt] {
				visited[pt] = true
				queue = append(queue, pt)
			}
		}
	}
	return group, len(libs)
}

func newBoard(size int) [][]int {
	b := make([][]int, size)
	for i := range b {
		b[i] = make([]int, size)
	}
	return b
}

func cloneBoard(src [][]int) [][]int {
	dst := make([][]int, len(src))
	for i := range src {
		dst[i] = make([]int, len(src[i]))
		copy(dst[i], src[i])
	}
	return dst
}

func boardHash(b [][]int) string {
	var sb strings.Builder
	sb.Grow(len(b) * len(b))
	for i := range b {
		for j := range b[i] {
			sb.WriteByte(byte('0' + b[i][j]))
		}
	}
	return sb.String()
}

func absInt(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
