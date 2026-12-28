package xiangqi

import (
	"encoding/json"
	"testing"

	"classplay/internal/platform"
)

func TestXiangqiRulesCannonHorseFlyingGeneralAndCheckmate(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "红方"},
		{Seat: 1, PlayerID: "p2", Nickname: "黑方"},
	}
	eng, err := New().NewMatch(players, nil)
	if err != nil {
		t.Fatalf("new match: %v", err)
	}
	m := eng.(*Match)

	doMove := func(seat, fr, fc, tr, tc int) (platform.ActionResult, error) {
		b, _ := json.Marshal(map[string]int{
			"fromRow": fr, "fromCol": fc, "toRow": tr, "toCol": tc,
		})
		return m.HandleAction(seat, "move", b)
	}

	// Red cannon (7,1) moves to center (7,4) — legal opening (当头炮).
	if _, err := doMove(0, 7, 1, 7, 4); err != nil {
		t.Fatalf("red cannon to center failed: %v", err)
	}

	// Black horse (0,1) trying to jump to (1,3) is blocked by elephant/advisor? No, leg (0,2) has Black Elephant (-3)!
	if _, err := doMove(1, 0, 1, 1, 3); err == nil {
		t.Fatalf("expected horse leg block at (0,2) to reject move (0,1)->(1,3)")
	}
	// Black advisor (0,3) moves to (1,4), becoming a screen in front of Black General (0,4).
	if _, err := doMove(1, 0, 3, 1, 4); err != nil {
		t.Fatalf("black advisor to (1,4) failed: %v", err)
	}

	// Red cannon (7,4) captures Black soldier at (3,4) using Red soldier (6,4) as screen ->
	// now Red cannon at (3,4) checks Black General (0,4) over Black advisor (1,4)!
	if _, err := doMove(0, 7, 4, 3, 4); err != nil {
		t.Fatalf("red cannon capture failed: %v", err)
	}
	if !m.inCheck {
		t.Fatalf("expected Black to be in check from center cannon")
	}

	// Bot must find a legal check-evasion move for Black.
	if _, acted, err := m.RunBotStep(1); err != nil || !acted {
		t.Fatalf("expected bot to escape check, acted=%v err=%v", acted, err)
	}
	if m.inCheck {
		t.Fatalf("expected Black not to remain in check after bot reply")
	}

	// Test Flying General & Checkmate on a clean custom endgame board.
	eng2, _ := New().NewMatch(players, nil)
	e := eng2.(*Match)
	e.board = [Rows][Cols]int{}
	e.board[0][4] = -PieceGeneral
	e.board[9][4] = PieceGeneral
	e.board[5][4] = PieceSoldier // only blocker between generals
	e.board[1][0] = PieceChariot
	e.board[2][1] = PieceChariot

	// Red soldier moving sideways at (5,4)->(5,3) would expose Flying General -> must be rejected!
	bBad, _ := json.Marshal(map[string]int{"fromRow": 5, "fromCol": 4, "toRow": 5, "toCol": 3})
	if _, err := e.HandleAction(0, "move", bBad); err == nil {
		t.Fatalf("expected flying general violation to be rejected")
	}

	// Red chariot (2,1)->(0,1) delivers checkmate (Black general blocked on row 1 by (1,0) chariot & cannot move up/down)!
	bMate, _ := json.Marshal(map[string]int{"fromRow": 2, "fromCol": 1, "toRow": 0, "toCol": 1})
	res, err := e.HandleAction(0, "move", bMate)
	if err != nil {
		t.Fatalf("checkmate move failed: %v", err)
	}
	if !res.Finished || res.WinnerSeat != 0 {
		t.Fatalf("expected Red checkmate win, got %+v", res)
	}
}
