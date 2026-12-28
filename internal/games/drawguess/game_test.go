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

func TestDrawGuessWordBankIdiomsAndResignHandling(t *testing.T) {
	// 1. Word bank must be rich, unique, and include plenty of 4-char idioms/words.
	seen := make(map[string]bool)
	idiomCount := 0
	for _, item := range wordBank {
		if seen[item.Word] {
			t.Fatalf("duplicate word in wordBank: %q", item.Word)
		}
		seen[item.Word] = true
		if item.Pack == "idiom" {
			idiomCount++
		}
	}
	if len(wordBank) < 200 || idiomCount < 80 {
		t.Fatalf("expected rich word bank (>=200 total, >=80 idioms), got total=%d idioms=%d", len(wordBank), idiomCount)
	}

	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "小明"},
		{Seat: 1, PlayerID: "p2", Nickname: "小红"},
		{Seat: 2, PlayerID: "p3", Nickname: "小刚"},
	}
	eng, err := New().NewMatch(players, map[string]any{"roundsPerPlayer": 1, "wordPack": "idiom"})
	if err != nil {
		t.Fatalf("new idiom match: %v", err)
	}
	m := eng.(*Match)

	v0 := m.StateFor(0).(StateView)
	if len(v0.WordChoices) != 3 || len(v0.WordChoiceMeta) != 3 {
		t.Fatalf("expected 3 choices with metadata, got %v / %v", v0.WordChoices, v0.WordChoiceMeta)
	}

	pickRaw, _ := json.Marshal(map[string]int{"index": 0})
	if _, err := m.HandleAction(0, "pick_word", pickRaw); err != nil {
		t.Fatalf("pick word: %v", err)
	}
	// Progressive hint for 4-char idiom reveals 1st & 3rd chars at <= 10s.
	hintLate := m.buildHint(8)
	runes := []rune(m.currentWord.Word)
	if len(runes) >= 4 && (!containsStr(hintLate, string(runes[0])) || !containsStr(hintLate, string(runes[2]))) {
		t.Fatalf("expected 4-char late hint to reveal 1st & 3rd chars, word=%q hint=%q", m.currentWord.Word, hintLate)
	}

	// Seat 1 leaves mid-round; seat 2 guesses right -> round immediately reveals without waiting for seat 1!
	if res, err := m.HandleResign(1); err != nil || res.Finished {
		t.Fatalf("seat 1 resign in 3-player game should keep playing, res=%+v err=%v", res, err)
	}
	guessRaw, _ := json.Marshal(map[string]string{"text": m.currentWord.Word})
	if _, err := m.HandleAction(2, "guess", guessRaw); err != nil {
		t.Fatalf("seat 2 guess: %v", err)
	}
	if m.phase != "reveal" {
		t.Fatalf("expected reveal immediately once all remaining active guessers solved, got %s", m.phase)
	}

	// Next turn must skip departed seat 1 and pick seat 2 as drawer!
	m.OnTick(time.Now().Add(10 * time.Second))
	if m.drawerSeat != 2 {
		t.Fatalf("expected departed seat 1 to be skipped and seat 2 chosen as drawer, got %d", m.drawerSeat)
	}

	// When seat 2 also leaves, only 1 player remains -> match finishes cleanly!
	res, err := m.HandleResign(2)
	if err != nil || !res.Finished || res.WinnerSeat != 0 {
		t.Fatalf("expected match finish when only 1 player left, res=%+v err=%v", res, err)
	}
}

func containsStr(s, sub string) bool {
	return len(sub) > 0 && len(s) >= len(sub) && func() bool {
		for i := 0; i <= len(s)-len(sub); i++ {
			if s[i:i+len(sub)] == sub {
				return true
			}
		}
		return false
	}()
}
