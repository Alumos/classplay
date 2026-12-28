package uno

import (
	"encoding/json"
	"testing"

	"classplay/internal/platform"
)

func TestUNOStackingAndVictory(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "小明"},
		{Seat: 1, PlayerID: "p2", Nickname: "小红"},
		{Seat: 2, PlayerID: "p3", Nickname: "小刚"},
	}
	eng, err := New().NewMatch(players, nil)
	if err != nil {
		t.Fatalf("new uno: %v", err)
	}
	m := eng.(*Match)

	// Set controlled top card and hands to test +2 stacking and win.
	m.discard = []Card{{ID: 900, Color: "red", Value: "5"}}
	m.activeColor = "red"
	m.hands[0] = []Card{{ID: 1, Color: "red", Value: "draw2"}, {ID: 2, Color: "blue", Value: "3"}}
	m.hands[1] = []Card{{ID: 3, Color: "blue", Value: "draw2"}, {ID: 4, Color: "green", Value: "9"}}
	m.hands[2] = []Card{{ID: 5, Color: "yellow", Value: "1"}}

	// Seat 0 plays red +2 -> pendingDraw = 2, turn = 1.
	b0, _ := json.Marshal(map[string]any{"cardId": 1})
	if _, err := m.HandleAction(0, "play", b0); err != nil {
		t.Fatalf("seat 0 play +2: %v", err)
	}
	if m.pendingDraw != 2 || m.turn != 1 {
		t.Fatalf("expected pendingDraw 2 turn 1, got %d %d", m.pendingDraw, m.turn)
	}

	// Seat 1 stacks blue +2 -> pendingDraw = 4, turn = 2!
	b1, _ := json.Marshal(map[string]any{"cardId": 3})
	if _, err := m.HandleAction(1, "play", b1); err != nil {
		t.Fatalf("seat 1 stack +2: %v", err)
	}
	if m.pendingDraw != 4 || m.turn != 2 {
		t.Fatalf("expected stacked pendingDraw 4 turn 2, got %d %d", m.pendingDraw, m.turn)
	}

	// Seat 2 has no draw card -> accepts penalty and draws 4 cards.
	if _, err := m.HandleAction(2, "draw", nil); err != nil {
		t.Fatalf("seat 2 draw penalty: %v", err)
	}
	if len(m.hands[2]) != 5 || m.pendingDraw != 0 || m.turn != 0 {
		t.Fatalf("expected seat 2 hand=5 pendingDraw=0 turn=0, got %d %d %d", len(m.hands[2]), m.pendingDraw, m.turn)
	}

	// Seat 0 plays final card (blue 3 on blue +2) -> wins!
	bWin, _ := json.Marshal(map[string]any{"cardId": 2})
	res, err := m.HandleAction(0, "play", bWin)
	if err != nil {
		t.Fatalf("seat 0 win: %v", err)
	}
	if !res.Finished || res.WinnerSeat != 0 {
		t.Fatalf("expected seat 0 victory, got %+v", res)
	}
}
