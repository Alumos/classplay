package gomoku

import (
	"encoding/json"
	"testing"

	"classplay/internal/platform"
)

func TestGomokuWinAndUndo(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "黑方"},
		{Seat: 1, PlayerID: "p2", Nickname: "白方"},
	}
	eng, err := New().NewMatch(players, nil)
	if err != nil {
		t.Fatalf("new match: %v", err)
	}
	mustPlace := func(seat, r, c int) platform.ActionResult {
		b, _ := json.Marshal(map[string]int{"row": r, "col": c})
		res, err := eng.HandleAction(seat, "place", b)
		if err != nil {
			t.Fatalf("place(%d,%d,%d): %v", seat, r, c, err)
		}
		return res
	}

	// Build 4 in a row for Black, then test undo before winning.
	mustPlace(0, 7, 3)
	mustPlace(1, 8, 3)
	mustPlace(0, 7, 4)
	mustPlace(1, 8, 4)
	mustPlace(0, 7, 5)
	mustPlace(1, 8, 5)
	mustPlace(0, 7, 6)
	mustPlace(1, 8, 6)

	// Undo request by seat 0, accepted by seat 1.
	if _, err := eng.HandleAction(0, "undo_request", nil); err != nil {
		t.Fatalf("undo request: %v", err)
	}
	if _, err := eng.HandleAction(1, "undo_accept", nil); err != nil {
		t.Fatalf("undo accept: %v", err)
	}
	if eng.CurrentTurnSeat() != 0 {
		t.Fatalf("expected seat 0 turn after undo, got %d", eng.CurrentTurnSeat())
	}

	mustPlace(0, 7, 6)
	mustPlace(1, 8, 6)
	res := mustPlace(0, 7, 7)
	if !res.Finished || res.WinnerSeat != 0 {
		t.Fatalf("expected Black win, got %+v", res)
	}
	view := eng.StateFor(0).(StateView)
	if len(view.WinLine) != 5 {
		t.Fatalf("expected 5-stone winLine, got %+v", view.WinLine)
	}
}
