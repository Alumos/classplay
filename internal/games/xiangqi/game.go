package xiangqi

import (
	"encoding/json"
	"errors"
	"fmt"

	"classplay/internal/platform"
)

const (
	Rows = 10
	Cols = 9

	PieceGeneral  = 1 // 帅 / 将
	PieceAdvisor  = 2 // 仕 / 士
	PieceElephant = 3 // 相 / 象
	PieceHorse    = 4 // 马 / 馬
	PieceChariot  = 5 // 车 / 車
	PieceCannon   = 6 // 炮 / 砲
	PieceSoldier  = 7 // 兵 / 卒
)

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "xiangqi",
		Name:        "中国象棋",
		Subtitle:    "楚河汉界 · 传统红黑对弈",
		Description: "完整遵循传统象棋规则（蹩马腿、塞象眼、隔山打牛、老将照面、将死与困毙判定），支持红黑视角自动翻转、走法提示、悔棋与电脑陪玩。",
		Category:    "board",
		Kind:        platform.KindMultiplayer,
		ScoreMode:   platform.ScoreModeWins,
		ScoreUnit:   "胜",
		MinPlayers:  2,
		MaxPlayers:  2,
		SupportsBot: true,
		Tags:        []string{"双人联机", "棋类", "支持AI"},
	}
}

func (m *Module) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return 0, nil, errors.New("中国象棋为联机对弈游戏")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, _ map[string]any) (platform.MatchEngine, error) {
	if len(players) != 2 {
		return nil, errors.New("中国象棋需要 2 位玩家")
	}
	return &Match{
		players:       players,
		board:         initialBoard(),
		turn:          0, // seat 0 = Red (+), seat 1 = Black (-)
		winnerSeat:    -1,
		undoRequester: -1,
	}, nil
}

type Move struct {
	FromRow  int `json:"fromRow"`
	FromCol  int `json:"fromCol"`
	ToRow    int `json:"toRow"`
	ToCol    int `json:"toCol"`
	Piece    int `json:"piece"`
	Captured int `json:"captured"`
	Seat     int `json:"seat"`
}

type snapshot struct {
	board         [Rows][Cols]int
	turn          int
	inCheck       bool
	noCapturePlys int
	capturedRed   []int
	capturedBlack []int
	move          Move
}

type StateView struct {
	Board         [][]int             `json:"board"`
	Turn          int                 `json:"turn"`
	MoveCount     int                 `json:"moveCount"`
	InCheck       bool                `json:"inCheck"`
	LastMove      *Move               `json:"lastMove,omitempty"`
	LegalMoves    map[string][][2]int `json:"legalMoves,omitempty"`
	CapturedByRed []int               `json:"capturedByRed"`
	CapturedByBlk []int               `json:"capturedByBlack"`
	Finished      bool                `json:"finished"`
	WinnerSeat    int                 `json:"winnerSeat"`
	IsDraw        bool                `json:"isDraw"`
	UndoRequester int                 `json:"undoRequester"`
}

type Match struct {
	players       []platform.SeatPlayer
	board         [Rows][Cols]int
	turn          int
	inCheck       bool
	noCapturePlys int
	capturedByRed []int // black pieces captured by Red (stored as abs piece type)
	capturedByBlk []int // red pieces captured by Black (stored as abs piece type)
	history       []snapshot
	finished      bool
	winnerSeat    int
	isDraw        bool
	undoRequester int
}

func initialBoard() [Rows][Cols]int {
	var b [Rows][Cols]int
	// Black (top, negative)
	b[0] = [Cols]int{-5, -4, -3, -2, -1, -2, -3, -4, -5}
	b[2][1] = -6
	b[2][7] = -6
	for c := 0; c < Cols; c += 2 {
		b[3][c] = -7
	}
	// Red (bottom, positive)
	for c := 0; c < Cols; c += 2 {
		b[6][c] = 7
	}
	b[7][1] = 6
	b[7][7] = 6
	b[9] = [Cols]int{5, 4, 3, 2, 1, 2, 3, 4, 5}
	return b
}

func (g *Match) StateFor(viewerSeat int) any {
	boardSlice := make([][]int, Rows)
	for r := 0; r < Rows; r++ {
		boardSlice[r] = make([]int, Cols)
		copy(boardSlice[r], g.board[r][:])
	}
	var last *Move
	if len(g.history) > 0 {
		m := g.history[len(g.history)-1].move
		last = &m
	}
	var legal map[string][][2]int
	if !g.finished && viewerSeat == g.turn {
		legal = make(map[string][][2]int)
		for _, mv := range allLegalMoves(&g.board, g.turn) {
			key := fmt.Sprintf("%d,%d", mv.FromRow, mv.FromCol)
			legal[key] = append(legal[key], [2]int{mv.ToRow, mv.ToCol})
		}
	}
	capRed := append([]int{}, g.capturedByRed...)
	capBlk := append([]int{}, g.capturedByBlk...)
	return StateView{
		Board:         boardSlice,
		Turn:          g.turn,
		MoveCount:     len(g.history),
		InCheck:       g.inCheck,
		LastMove:      last,
		LegalMoves:    legal,
		CapturedByRed: capRed,
		CapturedByBlk: capBlk,
		Finished:      g.finished,
		WinnerSeat:    g.winnerSeat,
		IsDraw:        g.isDraw,
		UndoRequester: g.undoRequester,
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
	case "move":
		var req struct {
			FromRow int `json:"fromRow"`
			FromCol int `json:"fromCol"`
			ToRow   int `json:"toRow"`
			ToCol   int `json:"toCol"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("走子参数无效")
		}
		return g.applyMove(seat, req.FromRow, req.FromCol, req.ToRow, req.ToCol)

	case "undo_request":
		if len(g.history) == 0 {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前尚未走子")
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
	g.inCheck = last.inCheck
	g.noCapturePlys = last.noCapturePlys
	g.capturedByRed = append([]int{}, last.capturedRed...)
	g.capturedByBlk = append([]int{}, last.capturedBlack...)
	g.history = g.history[:len(g.history)-1]
}

func (g *Match) applyMove(seat, fr, fc, tr, tc int) (platform.ActionResult, error) {
	if seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你走子")
	}
	if !inBounds(fr, fc) || !inBounds(tr, tc) {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("坐标超出棋盘范围")
	}
	piece := g.board[fr][fc]
	if !belongsToSeat(piece, seat) {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("请选择己方棋子")
	}

	legal := false
	for _, dest := range pseudoMovesForPiece(&g.board, fr, fc) {
		if dest[0] == tr && dest[1] == tc {
			next := g.board
			next[tr][tc] = piece
			next[fr][fc] = 0
			if !isInCheck(&next, seat) {
				legal = true
			} else {
				return platform.ActionResult{WinnerSeat: -1}, errors.New("不能送将或导致将帅照面")
			}
			break
		}
	}
	if !legal {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("该走法不符合象棋规则")
	}

	captured := g.board[tr][tc]
	mv := Move{
		FromRow:  fr,
		FromCol:  fc,
		ToRow:    tr,
		ToCol:    tc,
		Piece:    piece,
		Captured: captured,
		Seat:     seat,
	}

	g.history = append(g.history, snapshot{
		board:         g.board,
		turn:          g.turn,
		inCheck:       g.inCheck,
		noCapturePlys: g.noCapturePlys,
		capturedRed:   append([]int{}, g.capturedByRed...),
		capturedBlack: append([]int{}, g.capturedByBlk...),
		move:          mv,
	})

	g.board[tr][tc] = piece
	g.board[fr][fc] = 0
	g.undoRequester = -1

	if captured != 0 {
		g.noCapturePlys = 0
		if seat == 0 {
			g.capturedByRed = append(g.capturedByRed, absInt(captured))
		} else {
			g.capturedByBlk = append(g.capturedByBlk, absInt(captured))
		}
	} else {
		g.noCapturePlys++
	}

	opp := 1 - seat
	oppInCheck := isInCheck(&g.board, opp)
	oppMoves := allLegalMoves(&g.board, opp)

	colorLabel := "红方"
	if seat == 1 {
		colorLabel = "黑方"
	}

	if len(oppMoves) == 0 {
		g.finished = true
		g.winnerSeat = seat
		g.inCheck = oppInCheck
		reason := "绝杀（将死）"
		if !oppInCheck {
			reason = "困毙（对方无子可走）"
		}
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: seat,
			Summary:    fmt.Sprintf("%s（%s）%s获胜！", g.players[seat].Nickname, colorLabel, reason),
		}, nil
	}

	if g.noCapturePlys >= 120 {
		g.finished = true
		g.isDraw = true
		g.winnerSeat = -1
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: -1,
			IsDraw:     true,
			Summary:    "连续 60 回合无吃子，自然限着判和！",
		}, nil
	}

	g.turn = opp
	g.inCheck = oppInCheck

	var event string
	if oppInCheck {
		event = fmt.Sprintf("%s（%s）将军！", g.players[seat].Nickname, colorLabel)
	}
	return platform.ActionResult{WinnerSeat: -1, Event: event}, nil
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
		Summary:    fmt.Sprintf("%s 认输，%s 获胜！", g.players[seat].Nickname, g.players[winner].Nickname),
	}, nil
}

func (g *Match) RunBotStep(seat int) (platform.ActionResult, bool, error) {
	if g.finished || seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, false, nil
	}
	moves := allLegalMoves(&g.board, seat)
	if len(moves) == 0 {
		return platform.ActionResult{WinnerSeat: -1}, false, nil
	}

	best := moves[0]
	bestScore := -1000000
	alpha := -1000000
	beta := 1000000

	for _, mv := range moves {
		next := g.board
		next[mv.ToRow][mv.ToCol] = next[mv.FromRow][mv.FromCol]
		next[mv.FromRow][mv.FromCol] = 0
		score := -negamax(&next, 1-seat, 1, -beta, -alpha)
		if score > bestScore {
			bestScore = score
			best = mv
		}
		if score > alpha {
			alpha = score
		}
	}
	res, err := g.applyMove(seat, best.FromRow, best.FromCol, best.ToRow, best.ToCol)
	return res, err == nil, err
}

func negamax(board *[Rows][Cols]int, seat, depth, alpha, beta int) int {
	moves := allLegalMoves(board, seat)
	if len(moves) == 0 {
		return -50000 - depth*100
	}
	if depth == 0 {
		return evaluateBoard(board, seat)
	}
	best := -1000000
	for _, mv := range moves {
		next := *board
		next[mv.ToRow][mv.ToCol] = next[mv.FromRow][mv.FromCol]
		next[mv.FromRow][mv.FromCol] = 0
		val := -negamax(&next, 1-seat, depth-1, -beta, -alpha)
		if val > best {
			best = val
		}
		if val > alpha {
			alpha = val
		}
		if alpha >= beta {
			break
		}
	}
	return best
}

func evaluateBoard(board *[Rows][Cols]int, seat int) int {
	baseVal := [8]int{0, 10000, 220, 230, 460, 1000, 500, 120}
	redScore := 0
	blkScore := 0

	for r := 0; r < Rows; r++ {
		for c := 0; c < Cols; c++ {
			p := board[r][c]
			if p == 0 {
				continue
			}
			t := absInt(p)
			val := baseVal[t]
			centerBonus := 4 - absInt(c-4)
			if p > 0 {
				// Red advances upward (smaller row)
				if t == PieceSoldier && r <= 4 {
					val += 90 + centerBonus*8
				} else if t == PieceHorse || t == PieceCannon || t == PieceChariot {
					val += centerBonus*5 + (9-r)*2
				}
				redScore += val
			} else {
				// Black advances downward (larger row)
				if t == PieceSoldier && r >= 5 {
					val += 90 + centerBonus*8
				} else if t == PieceHorse || t == PieceCannon || t == PieceChariot {
					val += centerBonus*5 + r*2
				}
				blkScore += val
			}
		}
	}
	if seat == 0 {
		return redScore - blkScore
	}
	return blkScore - redScore
}

func allLegalMoves(board *[Rows][Cols]int, seat int) []Move {
	var out []Move
	for r := 0; r < Rows; r++ {
		for c := 0; c < Cols; c++ {
			p := board[r][c]
			if !belongsToSeat(p, seat) {
				continue
			}
			for _, dst := range pseudoMovesForPiece(board, r, c) {
				next := *board
				next[dst[0]][dst[1]] = p
				next[r][c] = 0
				if !isInCheck(&next, seat) {
					out = append(out, Move{
						FromRow:  r,
						FromCol:  c,
						ToRow:    dst[0],
						ToCol:    dst[1],
						Piece:    p,
						Captured: board[dst[0]][dst[1]],
						Seat:     seat,
					})
				}
			}
		}
	}
	return out
}

func isInCheck(board *[Rows][Cols]int, seat int) bool {
	myKing := PieceGeneral
	oppKing := -PieceGeneral
	if seat == 1 {
		myKing = -PieceGeneral
		oppKing = PieceGeneral
	}

	kr, kc := -1, -1
	okr, okc := -1, -1
	for r := 0; r < Rows; r++ {
		for c := 3; c <= 5; c++ {
			if board[r][c] == myKing {
				kr, kc = r, c
			} else if board[r][c] == oppKing {
				okr, okc = r, c
			}
		}
	}
	if kr == -1 {
		return true
	}

	// Flying general rule (将帅照面)
	if okr != -1 && kc == okc {
		minR, maxR := kr, okr
		if minR > maxR {
			minR, maxR = maxR, minR
		}
		clear := true
		for r := minR + 1; r < maxR; r++ {
			if board[r][kc] != 0 {
				clear = false
				break
			}
		}
		if clear {
			return true
		}
	}

	// Check if any opponent piece can attack (kr, kc)
	oppSeat := 1 - seat
	for r := 0; r < Rows; r++ {
		for c := 0; c < Cols; c++ {
			if !belongsToSeat(board[r][c], oppSeat) {
				continue
			}
			for _, dst := range pseudoMovesForPiece(board, r, c) {
				if dst[0] == kr && dst[1] == kc {
					return true
				}
			}
		}
	}
	return false
}

func pseudoMovesForPiece(board *[Rows][Cols]int, r, c int) [][2]int {
	p := board[r][c]
	if p == 0 {
		return nil
	}
	isRed := p > 0
	seat := 0
	if !isRed {
		seat = 1
	}
	kind := absInt(p)
	var dsts [][2]int

	canLand := func(nr, nc int) bool {
		return inBounds(nr, nc) && !belongsToSeat(board[nr][nc], seat)
	}

	switch kind {
	case PieceGeneral:
		dirs := [4][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}}
		for _, d := range dirs {
			nr, nc := r+d[0], c+d[1]
			if inPalace(nr, nc, isRed) && canLand(nr, nc) {
				dsts = append(dsts, [2]int{nr, nc})
			}
		}

	case PieceAdvisor:
		dirs := [4][2]int{{-1, -1}, {-1, 1}, {1, -1}, {1, 1}}
		for _, d := range dirs {
			nr, nc := r+d[0], c+d[1]
			if inPalace(nr, nc, isRed) && canLand(nr, nc) {
				dsts = append(dsts, [2]int{nr, nc})
			}
		}

	case PieceElephant:
		dirs := [4][2]int{{-2, -2}, {-2, 2}, {2, -2}, {2, 2}}
		for _, d := range dirs {
			nr, nc := r+d[0], c+d[1]
			er, ec := r+d[0]/2, c+d[1]/2
			if !inBounds(nr, nc) {
				continue
			}
			// Cannot cross the river.
			if isRed && nr < 5 {
				continue
			}
			if !isRed && nr > 4 {
				continue
			}
			// Blocked elephant eye (塞象眼).
			if board[er][ec] != 0 {
				continue
			}
			if canLand(nr, nc) {
				dsts = append(dsts, [2]int{nr, nc})
			}
		}

	case PieceHorse:
		steps := [8][4]int{
			{-2, -1, -1, 0}, {-2, 1, -1, 0},
			{2, -1, 1, 0}, {2, 1, 1, 0},
			{-1, -2, 0, -1}, {1, -2, 0, -1},
			{-1, 2, 0, 1}, {1, 2, 0, 1},
		}
		for _, s := range steps {
			nr, nc := r+s[0], c+s[1]
			lr, lc := r+s[2], c+s[3]
			if inBounds(nr, nc) && board[lr][lc] == 0 && canLand(nr, nc) {
				dsts = append(dsts, [2]int{nr, nc})
			}
		}

	case PieceChariot:
		dirs := [4][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}}
		for _, d := range dirs {
			for step := 1; step < 10; step++ {
				nr, nc := r+d[0]*step, c+d[1]*step
				if !inBounds(nr, nc) {
					break
				}
				if board[nr][nc] == 0 {
					dsts = append(dsts, [2]int{nr, nc})
				} else {
					if !belongsToSeat(board[nr][nc], seat) {
						dsts = append(dsts, [2]int{nr, nc})
					}
					break
				}
			}
		}

	case PieceCannon:
		dirs := [4][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}}
		for _, d := range dirs {
			jumped := false
			for step := 1; step < 10; step++ {
				nr, nc := r+d[0]*step, c+d[1]*step
				if !inBounds(nr, nc) {
					break
				}
				cell := board[nr][nc]
				if !jumped {
					if cell == 0 {
						dsts = append(dsts, [2]int{nr, nc})
					} else {
						jumped = true
					}
				} else if cell != 0 {
					if !belongsToSeat(cell, seat) {
						dsts = append(dsts, [2]int{nr, nc})
					}
					break
				}
			}
		}

	case PieceSoldier:
		if isRed {
			if canLand(r-1, c) {
				dsts = append(dsts, [2]int{r - 1, c})
			}
			if r <= 4 {
				if canLand(r, c-1) {
					dsts = append(dsts, [2]int{r, c - 1})
				}
				if canLand(r, c+1) {
					dsts = append(dsts, [2]int{r, c + 1})
				}
			}
		} else {
			if canLand(r+1, c) {
				dsts = append(dsts, [2]int{r + 1, c})
			}
			if r >= 5 {
				if canLand(r, c-1) {
					dsts = append(dsts, [2]int{r, c - 1})
				}
				if canLand(r, c+1) {
					dsts = append(dsts, [2]int{r, c + 1})
				}
			}
		}
	}

	return dsts
}

func inBounds(r, c int) bool {
	return r >= 0 && r < Rows && c >= 0 && c < Cols
}

func inPalace(r, c int, isRed bool) bool {
	if c < 3 || c > 5 {
		return false
	}
	if isRed {
		return r >= 7 && r <= 9
	}
	return r >= 0 && r <= 2
}

func belongsToSeat(piece, seat int) bool {
	if seat == 0 {
		return piece > 0
	}
	return piece < 0
}

func absInt(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
