package snooker

import (
	"encoding/json"
	"math"
	"testing"

	"classplay/internal/platform"
)

func TestSnookerPhysicsPotFoulAndEightBall(t *testing.T) {
	players := []platform.SeatPlayer{
		{Seat: 0, PlayerID: "p1", Nickname: "丁俊晖"},
		{Seat: 1, PlayerID: "p2", Nickname: "奥沙利文"},
	}

	eng, err := New().NewMatch(players, map[string]any{"mode": "snooker6"})
	if err != nil {
		t.Fatalf("new snooker6 match: %v", err)
	}
	m := eng.(*Match)

	// Place cue ball right behind a straight-in red toward top-right corner pocket!
	// Move red #10 near top-right pocket (894, 6) and place cue in line behind it.
	m.phase = "aim"
	m.balls[0].X, m.balls[0].Y = 760, 140
	// Clear other balls out of the line
	for i := 1; i < len(m.balls); i++ {
		if m.balls[i].ID == 10 {
			m.balls[i].X, m.balls[i].Y = 835, 65
		} else {
			m.balls[i].Potted = true
		}
	}
	angle := math.Atan2(65-140, 835-760)
	b, _ := json.Marshal(map[string]float64{"angle": angle, "power": 0.55, "spinX": 0, "spinY": -0.6})
	if _, err := m.HandleAction(0, "shoot", b); err != nil {
		t.Fatalf("shoot red: %v", err)
	}
	if m.scores[0] != 1 || m.turn != 0 || m.targetType != "color" {
		t.Fatalf("expected red pot (+1, keep turn, target color), got score=%v turn=%d target=%s last=%s",
			m.scores, m.turn, m.targetType, m.lastAction)
	}
	if m.lastShot == nil || len(m.lastShot.Frames) < 5 {
		t.Fatalf("expected replay keyframes recorded, got %+v", m.lastShot)
	}

	// Test foul on empty miss -> opponent gets +4 points and turn switches!
	bMiss, _ := json.Marshal(map[string]float64{"angle": math.Pi, "power": 0.2})
	if _, err := m.HandleAction(0, "shoot", bMiss); err != nil {
		t.Fatalf("shoot miss: %v", err)
	}
	if !m.lastFoul || m.scores[1] < 4 || m.turn != 1 {
		t.Fatalf("expected foul penalty to seat 1, got foul=%v scores=%v turn=%d", m.lastFoul, m.scores, m.turn)
	}

	// Test 8-ball mode rack & bot execution.
	eng8, err := New().NewMatch(players, map[string]any{"mode": "8ball"})
	if err != nil {
		t.Fatalf("new 8ball match: %v", err)
	}
	m8 := eng8.(*Match)
	if len(m8.balls) != 16 {
		t.Fatalf("expected 16 balls in 8ball, got %d", len(m8.balls))
	}
	if _, acted, err := m8.RunBotStep(0); err != nil || !acted {
		t.Fatalf("expected 8ball bot shot to succeed, acted=%v err=%v", acted, err)
	}
}
