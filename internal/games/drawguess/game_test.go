package drawguess

import (
	"encoding/json"
	"testing"
	"time"

	"classplay/internal/platform"
)

func TestDrawGuessSecretHidingGuessingAndTimerAdvance(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "小明"},
		{Seat: 1, PlayerID: "p2", Nickname: "小红"},
		{Seat: 2, PlayerID: "p3", Nickname: "小刚"},
	}
	eng, err := New().NewMatch(players, map[string]any{"roundsPerPlayer": 1, "wordPack": "cs"})
	if err != nil {
		t.Fatalf("new drawguess: %v", err)
	}
	m := eng.(*Match)

	// Drawer (seat 0) sees choices; guesser (seat 1) must NOT see choices or secret word.
	v0 := m.StateFor(0).(StateView)
	v1 := m.StateFor(1).(StateView)
	if len(v0.WordChoices) != 3 || len(v1.WordChoices) != 0 {
		t.Fatalf("word choice visibility mismatch: drawer=%v guesser=%v", v0.WordChoices, v1.WordChoices)
	}

	// Drawer picks word 0.
	pickRaw, _ := json.Marshal(map[string]int{"index": 0})
	if _, err := m.HandleAction(0, "pick_word", pickRaw); err != nil {
		t.Fatalf("pick word: %v", err)
	}
	secret := m.StateFor(0).(StateView).SecretWord
	if secret == "" || m.StateFor(1).(StateView).SecretWord != "" {
		t.Fatalf("secret word leaked to guesser!")
	}

	// Drawer submits stroke.
	strokeRaw, _ := json.Marshal(Stroke{Color: "#dc2626", Width: 5, Points: []float64{10, 10, 50, 50}})
	if _, err := m.HandleAction(0, "stroke", strokeRaw); err != nil {
		t.Fatalf("stroke: %v", err)
	}

	// Both guessers guess correctly -> auto transitions to reveal!
	guessRaw, _ := json.Marshal(map[string]string{"text": secret})
	if _, err := m.HandleAction(1, "guess", guessRaw); err != nil {
		t.Fatalf("seat 1 guess: %v", err)
	}
	if _, err := m.HandleAction(2, "guess", guessRaw); err != nil {
		t.Fatalf("seat 2 guess: %v", err)
	}
	if m.phase != "reveal" {
		t.Fatalf("expected reveal phase once all guessers solved, got %s", m.phase)
	}
	if m.scores[1] <= m.scores[2] || m.scores[0] == 0 {
		t.Fatalf("unexpected scores: %v", m.scores)
	}

	// Tick past reveal -> rotates to seat 1 as drawer.
	m.OnTick(time.Now().Add(10 * time.Second))
	if m.drawerSeat != 1 || m.phase != "choosing" {
		t.Fatalf("expected seat 1 choosing next, got drawer=%d phase=%s", m.drawerSeat, m.phase)
	}
}
