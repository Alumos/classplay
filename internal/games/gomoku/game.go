package gomoku

import (
	"encoding/json"
	"errors"
	"fmt"

	"classplay/internal/platform"
)

const BoardSize = 15

type Module struct{}

func New() *Module { return &Module{} }

func (m *Module) Meta() platform.GameMeta {
	return platform.GameMeta{
		ID:          "gomoku",
		Name:        "五子棋",
		Subtitle:    "15×15 经典黑白连珠对弈",
		Description: "黑白双方交替落子，率先在横、竖或斜方向连成五子者获胜。支持快速匹配、口令同桌约战、悔棋与观战。",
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
	return 0, nil, errors.New("五子棋为联机对弈游戏")
}

func (m *Module) NewMatch(players []platform.SeatPlayer, _ map[string]any) (platform.MatchEngine, error) {
	if len(players) != 2 {
		return nil, errors.New("五子棋需要 2 位玩家")
	}
	board := make([][]int, BoardSize)
	for i := range board {
		board[i] = make([]int, BoardSize)
	}
	return &Match{
		players:      players,
		board:        board,
		turn:         0, // seat 0 = Black (1), seat 1 = White (2)
		winnerSeat:   -1,
		undoRequester: -1,
	}, nil
}

type Move struct {
	Row   int `json:"row"`
	Col   int `json:"col"`
	Stone int `json:"stone"` // 1=Black, 2=White
	Seat  int `json:"seat"`
}

type StateView struct {
	BoardSize     int      `json:"boardSize"`
	Board         [][]int  `json:"board"`
	Turn          int      `json:"turn"`
	MoveCount     int      `json:"moveCount"`
	LastMove      *Move    `json:"lastMove,omitempty"`
	WinLine       [][2]int `json:"winLine,omitempty"`
	Finished      bool     `json:"finished"`
	WinnerSeat    int      `json:"winnerSeat"`
	IsDraw        bool     `json:"isDraw"`
	UndoRequester int      `json:"undoRequester"` // -1 if none
}

type Match struct {
	players       []platform.SeatPlayer
	board         [][]int
	turn          int
	history       []Move
	winLine       [][2]int
	finished      bool
	winnerSeat    int
	isDraw        bool
	undoRequester int
}

func (g *Match) StateFor(_ int) any {
	boardCopy := make([][]int, BoardSize)
	for i := range g.board {
		boardCopy[i] = make([]int, BoardSize)
		copy(boardCopy[i], g.board[i])
	}
	var last *Move
	if len(g.history) > 0 {
		m := g.history[len(g.history)-1]
		last = &m
	}
	return StateView{
		BoardSize:     BoardSize,
		Board:         boardCopy,
		Turn:          g.turn,
		MoveCount:     len(g.history),
		LastMove:      last,
		WinLine:       g.winLine,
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
	case "place":
		var req struct {
			Row int `json:"row"`
			Col int `json:"col"`
		}
		if err := json.Unmarshal(payload, &req); err != nil {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("落子参数无效")
		}
		return g.placeStone(seat, req.Row, req.Col)

	case "undo_request":
		if len(g.history) == 0 {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前还没有落子，无法悔棋")
		}
		// If playing against a bot, immediately roll back back to the human's turn.
		otherSeat := 1 - seat
		if g.players[otherSeat].IsBot {
			steps := 1
			if g.history[len(g.history)-1].Seat == otherSeat && len(g.history) >= 2 {
				steps = 2
			}
			for i := 0; i < steps && len(g.history) > 0; i++ {
				last := g.history[len(g.history)-1]
				g.board[last.Row][last.Col] = 0
				g.history = g.history[:len(g.history)-1]
				g.turn = last.Seat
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
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前没有来自对方的悔棋请求")
		}
		if len(g.history) > 0 {
			// Roll back until it's the requester's turn again (1 or 2 moves).
			for len(g.history) > 0 {
				last := g.history[len(g.history)-1]
				g.board[last.Row][last.Col] = 0
				g.history = g.history[:len(g.history)-1]
				g.turn = last.Seat
				if last.Seat == g.undoRequester {
					break
				}
			}
		}
		reqName := g.players[g.undoRequester].Nickname
		g.undoRequester = -1
		return platform.ActionResult{WinnerSeat: -1, Event: fmt.Sprintf("对方同意了 %s 的悔棋请求", reqName)}, nil

	case "undo_reject":
		if g.undoRequester == -1 || g.undoRequester == seat {
			return platform.ActionResult{WinnerSeat: -1}, errors.New("当前没有来自对方的悔棋请求")
		}
		g.undoRequester = -1
		return platform.ActionResult{WinnerSeat: -1, Event: "对方拒绝了悔棋请求"}, nil

	default:
		return platform.ActionResult{WinnerSeat: -1}, fmt.Errorf("不支持的操作: %s", actionType)
	}
}

func (g *Match) placeStone(seat, row, col int) (platform.ActionResult, error) {
	if seat != g.turn {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("还没轮到你落子")
	}
	if row < 0 || row >= BoardSize || col < 0 || col >= BoardSize {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("落子位置超出棋盘范围")
	}
	if g.board[row][col] != 0 {
		return platform.ActionResult{WinnerSeat: -1}, errors.New("该交叉点已有棋子")
	}

	stone := seat + 1
	g.board[row][col] = stone
	g.history = append(g.history, Move{Row: row, Col: col, Stone: stone, Seat: seat})
	g.undoRequester = -1

	if line := g.findWinLine(row, col, stone); len(line) >= 5 {
		g.finished = true
		g.winnerSeat = seat
		g.winLine = line
		colorLabel := "黑棋"
		if seat == 1 {
			colorLabel = "白棋"
		}
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: seat,
			Summary:    fmt.Sprintf("%s（%s）五子连珠获胜！", g.players[seat].Nickname, colorLabel),
		}, nil
	}

	if len(g.history) >= BoardSize*BoardSize {
		g.finished = true
		g.isDraw = true
		g.winnerSeat = -1
		return platform.ActionResult{
			Finished:   true,
			WinnerSeat: -1,
			IsDraw:     true,
			Summary:    "棋盘已满，双方握手言和！",
		}, nil
	}

	g.turn = 1 - g.turn
	return platform.ActionResult{WinnerSeat: -1}, nil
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
	r, c := g.pickBotMove(seat + 1)
	res, err := g.placeStone(seat, r, c)
	return res, err == nil, err
}

func (g *Match) findWinLine(row, col, stone int) [][2]int {
	dirs := [4][2]int{{0, 1}, {1, 0}, {1, 1}, {1, -1}}
	for _, d := range dirs {
		line := [][2]int{{row, col}}
		for step := 1; step < BoardSize; step++ {
			r, c := row+d[0]*step, col+d[1]*step
			if r < 0 || r >= BoardSize || c < 0 || c >= BoardSize || g.board[r][c] != stone {
				break
			}
			line = append(line, [2]int{r, c})
		}
		for step := 1; step < BoardSize; step++ {
			r, c := row-d[0]*step, col-d[1]*step
			if r < 0 || r >= BoardSize || c < 0 || c >= BoardSize || g.board[r][c] != stone {
				break
			}
			line = append([][2]int{{r, c}}, line...)
		}
		if len(line) >= 5 {
			return line
		}
	}
	return nil
}

// pickBotMove evaluates offense + defense line patterns for an enjoyable classroom AI opponent.
func (g *Match) pickBotMove(myStone int) (int, int) {
	if len(g.history) == 0 {
		return BoardSize / 2, BoardSize / 2
	}
	oppStone := 3 - myStone
	bestR, bestC := -1, -1
	bestScore := -1

	for r := 0; r < BoardSize; r++ {
		for c := 0; c < BoardSize; c++ {
			if g.board[r][c] != 0 {
				continue
			}
			if !g.hasNeighbor(r, c, 2) {
				continue
			}
			off := g.evalPoint(r, c, myStone)
			def := g.evalPoint(r, c, oppStone)
			// Slightly bias toward winning move first, then urgent defense.
			score := off*11/10 + def
			if off >= 100000 {
				score = 1000000
			} else if def >= 100000 {
				score = 500000
			}
			// Prefer center tie-breaker.
			dist := abs(r-BoardSize/2) + abs(c-BoardSize/2)
			score += (BoardSize - dist)
			if score > bestScore {
				bestScore = score
				bestR, bestC = r, c
			}
		}
	}
	if bestR == -1 {
		for r := 0; r < BoardSize; r++ {
			for c := 0; c < BoardSize; c++ {
				if g.board[r][c] == 0 {
					return r, c
				}
			}
		}
	}
	return bestR, bestC
}

func (g *Match) hasNeighbor(row, col, radius int) bool {
	for dr := -radius; dr <= radius; dr++ {
		for dc := -radius; dc <= radius; dc++ {
			if dr == 0 && dc == 0 {
				continue
			}
			r, c := row+dr, col+dc
			if r >= 0 && r < BoardSize && c >= 0 && c < BoardSize && g.board[r][c] != 0 {
				return true
			}
		}
	}
	return false
}

func (g *Match) evalPoint(row, col, stone int) int {
	dirs := [4][2]int{{0, 1}, {1, 0}, {1, 1}, {1, -1}}
	total := 0
	for _, d := range dirs {
		count := 1
		openEnds := 0

		for step := 1; step <= 4; step++ {
			r, c := row+d[0]*step, col+d[1]*step
			if r < 0 || r >= BoardSize || c < 0 || c >= BoardSize {
				break
			}
			if g.board[r][c] == stone {
				count++
			} else {
				if g.board[r][c] == 0 {
					openEnds++
				}
				break
			}
		}
		for step := 1; step <= 4; step++ {
			r, c := row-d[0]*step, col-d[1]*step
			if r < 0 || r >= BoardSize || c < 0 || c >= BoardSize {
				break
			}
			if g.board[r][c] == stone {
				count++
			} else {
				if g.board[r][c] == 0 {
					openEnds++
				}
				break
			}
		}

		switch {
		case count >= 5:
			total += 100000
		case count == 4 && openEnds == 2:
			total += 15000
		case count == 4 && openEnds == 1:
			total += 2500
		case count == 3 && openEnds == 2:
			total += 1800
		case count == 3 && openEnds == 1:
			total += 300
		case count == 2 && openEnds == 2:
			total += 200
		case count == 2 && openEnds == 1:
			total += 40
		default:
			total += 5
		}
	}
	return total
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
