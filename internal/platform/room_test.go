package platform

import (
	"encoding/json"
	"errors"
	"testing"

	"classplay/internal/store"
)

type dummyEngine struct {
	turn     int
	finished bool
	winner   int
}

func (d *dummyEngine) StateFor(viewerSeat int) any {
	return map[string]any{"turn": d.turn, "viewer": viewerSeat}
}
func (d *dummyEngine) HandleAction(seat int, actionType string, _ json.RawMessage) (ActionResult, error) {
	if seat != d.turn {
		return ActionResult{}, errors.New("not your turn")
	}
	if actionType == "win" {
		d.finished = true
		d.winner = seat
		return ActionResult{Finished: true, WinnerSeat: seat, Summary: "胜利"}, nil
	}
	d.turn = 1 - d.turn
	return ActionResult{WinnerSeat: -1}, nil
}
func (d *dummyEngine) CurrentTurnSeat() int { return d.turn }
func (d *dummyEngine) RunBotStep(seat int) (ActionResult, bool, error) {
	return ActionResult{WinnerSeat: -1}, false, nil
}
func (d *dummyEngine) HandleResign(seat int) (ActionResult, error) {
	d.finished = true
	d.winner = 1 - seat
	return ActionResult{Finished: true, WinnerSeat: 1 - seat, Summary: "对方认输"}, nil
}

type dummyModule struct{}

func (dummyModule) Meta() GameMeta {
	return GameMeta{
		ID:          "dummy",
		Name:        "测试对弈",
		Kind:        KindMultiplayer,
		ScoreMode:   ScoreModeWins,
		MinPlayers:  2,
		MaxPlayers:  2,
		SupportsBot: true,
	}
}
func (dummyModule) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return score, meta, nil
}
func (dummyModule) NewMatch(_ []SeatPlayer, _ map[string]any) (MatchEngine, error) {
	return &dummyEngine{winner: -1}, nil
}

func TestQuickMatchAndCodeRoomFlow(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	reg := NewRegistry(nil)
	if err := reg.Register(dummyModule{}); err != nil {
		t.Fatalf("register: %v", err)
	}
	hub := NewHub()
	rm := NewRoomManager(reg, st, hub, 50, true)
	defer rm.Close()

	p1, _ := st.UpsertPlayer("", "", "小明", "1排1座")
	p2, _ := st.UpsertPlayer("", "", "小红", "1排2座")

	// Quick match pairs p1 + p2 and auto-starts 2-player game.
	if err := rm.QuickMatch(p1, "dummy", nil); err != nil {
		t.Fatalf("p1 quick match: %v", err)
	}
	if snap := rm.LobbySnapshot(); snap.QueueCounts["dummy"] != 1 {
		t.Fatalf("expected queue count 1, got %+v", snap.QueueCounts)
	}
	if err := rm.QuickMatch(p2, "dummy", nil); err != nil {
		t.Fatalf("p2 quick match: %v", err)
	}

	snap := rm.LobbySnapshot()
	if len(snap.Rooms) != 1 || snap.Rooms[0].Status != RoomPlaying {
		t.Fatalf("expected 1 playing room after quick match, got %+v", snap.Rooms)
	}

	// Resign records match & persists winner.
	if err := rm.HandleResign(p1.ID); err != nil {
		t.Fatalf("resign: %v", err)
	}
	matches, err := st.RecentMatches("dummy", 10)
	if err != nil || len(matches) != 1 || matches[0].WinnerID != p2.ID {
		t.Fatalf("expected p2 win persisted, got %+v err=%v", matches, err)
	}

	// Code room + Bot flow.
	code, err := rm.CreateRoom(p1, "dummy", false, nil)
	if err != nil || len(code) != 4 {
		t.Fatalf("create private room: code=%q err=%v", code, err)
	}
	if err := rm.AddBot(p1.ID); err != nil {
		t.Fatalf("add bot: %v", err)
	}
	if err := rm.StartGame(p1.ID); err != nil {
		t.Fatalf("start game with bot: %v", err)
	}
}

type multiPartyEngine struct {
	resigned map[int]bool
	ticks    int
}

func (m *multiPartyEngine) StateFor(viewerSeat int) any {
	return map[string]any{"viewer": viewerSeat, "ticks": m.ticks}
}
func (m *multiPartyEngine) HandleAction(_ int, _ string, _ json.RawMessage) (ActionResult, error) {
	return ActionResult{WinnerSeat: -1}, nil
}
func (m *multiPartyEngine) CurrentTurnSeat() int { return 0 }
func (m *multiPartyEngine) RunBotStep(_ int) (ActionResult, bool, error) {
	return ActionResult{WinnerSeat: -1}, false, nil
}
func (m *multiPartyEngine) HandleResign(seat int) (ActionResult, error) {
	m.resigned[seat] = true
	return ActionResult{WinnerSeat: -1}, nil
}

type multiPartyModule struct{}

func (multiPartyModule) Meta() GameMeta {
	return GameMeta{
		ID:         "party3",
		Name:       "三人派对测试",
		Kind:       KindMultiplayer,
		ScoreMode:  ScoreModeWins,
		MinPlayers: 2,
		MaxPlayers: 8,
	}
}
func (multiPartyModule) ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error) {
	return score, meta, nil
}
func (multiPartyModule) NewMatch(_ []SeatPlayer, _ map[string]any) (MatchEngine, error) {
	return &multiPartyEngine{resigned: make(map[int]bool)}, nil
}

func TestLeaveMultiplayerRoomStopsRoomStatePushes(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	reg := NewRegistry(nil)
	if err := reg.Register(multiPartyModule{}); err != nil {
		t.Fatalf("register: %v", err)
	}
	hub := NewHub()
	rm := NewRoomManager(reg, st, hub, 50, true)
	defer rm.Close()

	p1, _ := st.UpsertPlayer("", "", "甲", "1座")
	p2, _ := st.UpsertPlayer("", "", "乙", "2座")
	p3, _ := st.UpsertPlayer("", "", "丙", "3座")

	code, err := rm.CreateRoom(p1, "party3", true, nil)
	if err != nil {
		t.Fatalf("create room: %v", err)
	}
	if err := rm.JoinRoom(p2, code, false); err != nil {
		t.Fatalf("p2 join: %v", err)
	}
	if err := rm.JoinRoom(p3, code, false); err != nil {
		t.Fatalf("p3 join: %v", err)
	}
	if err := rm.StartGame(p1.ID); err != nil {
		t.Fatalf("start game: %v", err)
	}

	// Player 2 leaves mid-match (3-player room keeps playing).
	rm.LeaveRoom(p2.ID)

	rm.mu.Lock()
	r := rm.rooms[code]
	pushes := rm.collectRoomPushesLocked(r)
	rm.mu.Unlock()

	for _, push := range pushes {
		if push.playerID == p2.ID {
			t.Fatalf("departed player %s must NOT receive room_state pushes after LeaveRoom!", p2.ID)
		}
	}
	if len(pushes) != 2 {
		t.Fatalf("expected pushes only for remaining 2 active players, got %d", len(pushes))
	}
}
