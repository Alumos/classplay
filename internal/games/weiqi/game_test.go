package weiqi

import (
	"encoding/json"
	"testing"

	"classplay/internal/platform"
)

func TestWeiqiCaptureSuicideKoAndScoring(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "黑棋"},
		{Seat: 1, PlayerID: "p2", Nickname: "白棋"},
	}
	eng, err := New().NewMatch(players, map[string]any{"boardSize": 9})
	if err != nil {
		t.Fatalf("new match: %v", err)
	}
	m := eng.(*Match)

	place := func(seat, r, c int) (platform.ActionResult, error) {
		b, _ := json.Marshal(map[string]int{"row": r, "col": c})
		return m.HandleAction(seat, "place", b)
	}

	// Capture corner stone at (0,0):
	// B(0,1), W(0,0), B(1,0) -> captures W(0,0)
	if _, err := place(0, 0, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := place(1, 0, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := place(0, 1, 0); err != nil {
		t.Fatal(err)
	}
	if m.board[0][0] != 0 || m.captures[0] != 1 {
		t.Fatalf("expected corner capture, board[0][0]=%d captures=%v", m.board[0][0], m.captures)
	}

	// Suicide check: White tries to play back at (0,0) surrounded by Black -> forbidden!
	if _, err := place(1, 0, 0); err == nil {
		t.Fatalf("expected suicide move at (0,0) to be rejected")
	}

	// Set up a Ko shape manually on a fresh 9x9 match to test immediate recapture prohibition.
	eng2, _ := New().NewMatch(players, map[string]any{"boardSize": 9})
	k := eng2.(*Match)
	// Black surrounds (1,2): (0,2), (2,2), (1,3); White surrounds (1,1): (0,1), (2,1), (1,0) and sits at (1,2)
	k.board[0][2] = 1
	k.board[2][2] = 1
	k.board[1][3] = 1
	k.board[1][2] = 2
	k.board[0][1] = 2
	k.board[2][1] = 2
	k.board[1][0] = 2
	// Black plays (1,1) -> captures White (1,2)!
	b1, _ := json.Marshal(map[string]int{"row": 1, "col": 1})
	if _, err := k.HandleAction(0, "place", b1); err != nil {
		t.Fatalf("ko capture: %v", err)
	}
	if k.board[1][2] != 0 {
		t.Fatalf("expected white stone at (1,2) captured")
	}
	// White immediately tries to recapture at (1,2) -> Ko violation!
	b2, _ := json.Marshal(map[string]int{"row": 1, "col": 2})
	if _, err := k.HandleAction(1, "place", b2); err == nil {
		t.Fatalf("expected immediate Ko recapture to be rejected")
	}

	// Double pass finishes match with area scoring.
	if _, err := k.HandleAction(1, "pass", nil); err != nil {
		t.Fatalf("white pass: %v", err)
	}
	res, err := k.HandleAction(0, "pass", nil)
	if err != nil {
		t.Fatalf("black pass: %v", err)
	}
	if !res.Finished {
		t.Fatalf("expected double pass to finish match")
	}
}
