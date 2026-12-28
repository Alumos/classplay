package ludo

import (
	"encoding/json"
	"testing"

	"classplay/internal/platform"
)

func TestLudoTakeoffJumpCaptureBounceAndWin(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "小明"},
		{Seat: 1, PlayerID: "p2", Nickname: "小红"},
	}
	eng, err := New().NewMatch(players, map[string]any{"takeoffRule": "56"})
	if err != nil {
		t.Fatalf("new match: %v", err)
	}
	m := eng.(*Match)

	var nextDie int
	m.rollFn = func() int { return nextDie }

	move := func(seat, piece int) platform.ActionResult {
		b, _ := json.Marshal(map[string]int{"piece": piece})
		res, err := m.HandleAction(seat, "move", b)
		if err != nil {
			t.Fatalf("move(%d,%d): %v", seat, piece, err)
		}
		return res
	}

	// Seat 0 rolls 5 -> takeoff piece 0 -> relPos 0, turn advances to seat 1.
	nextDie = 5
	if _, err := m.HandleAction(0, "roll", nil); err != nil {
		t.Fatalf("roll 5: %v", err)
	}
	move(0, 0)
	if m.pieces[0][0] != 0 || m.turn != 1 {
		t.Fatalf("expected piece 0 at start and turn 1, got pos=%d turn=%d", m.pieces[0][0], m.turn)
	}

	// Seat 1 rolls 4 (all in hangar) -> no movable pieces -> auto advances back to seat 0.
	nextDie = 4
	if _, err := m.HandleAction(1, "roll", nil); err != nil {
		t.Fatalf("roll 4: %v", err)
	}
	if m.turn != 0 {
		t.Fatalf("expected auto turn pass to 0, got %d", m.turn)
	}

	// Place seat 1's piece 0 at outer index 8 (seat 1 has color 2 -> start 26; (26 + 34) % 52 = 8).
	m.pieces[1][0] = 34
	// Seat 0 rolls 4 -> lands on relPos 4 (outer 4, same-color Red!) -> jumps +4 to relPos 8 (outer 8) -> captures seat 1 piece 0!
	nextDie = 4
	_, _ = m.HandleAction(0, "roll", nil)
	move(0, 0)
	if m.pieces[0][0] != 8 {
		t.Fatalf("expected jump to relPos 8, got %d", m.pieces[0][0])
	}
	if m.pieces[1][0] != -1 {
		t.Fatalf("expected opponent piece knocked back to hangar (-1), got %d", m.pieces[1][0])
	}

	// Test bounce-back and winning finish.
	m.turn = 0
	m.phase = "roll"
	m.pieces[0] = [4]int{FinishPos, FinishPos, FinishPos, 54}
	nextDie = 5 // 54 + 5 = 59 -> bounce back to 53
	_, _ = m.HandleAction(0, "roll", nil)
	move(0, 3)
	if m.pieces[0][3] != 53 {
		t.Fatalf("expected bounce-back to 53, got %d", m.pieces[0][3])
	}

	m.turn = 0
	m.phase = "roll"
	nextDie = 3 // 53 + 3 = 56 -> WIN!
	_, _ = m.HandleAction(0, "roll", nil)
	res := move(0, 3)
	if !res.Finished || res.WinnerSeat != 0 {
		t.Fatalf("expected seat 0 victory, got %+v", res)
	}
}
