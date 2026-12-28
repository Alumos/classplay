package store

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStorePersistenceAndLeaderboards(t *testing.T) {
	dataDir := t.TempDir()
	s, err := Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer s.Close()

	// Verify DB strictly lives inside dataDir.
	if _, err := os.Stat(filepath.Join(dataDir, "classplay.db")); err != nil {
		t.Fatalf("expected classplay.db inside dataDir: %v", err)
	}

	p1, err := s.UpsertPlayer("", "", "张三", "A1")
	if err != nil {
		t.Fatalf("upsert p1: %v", err)
	}
	p2, err := s.UpsertPlayer("", "", "李四", "A2")
	if err != nil {
		t.Fatalf("upsert p2: %v", err)
	}

	// Update nickname with valid auth token.
	p1Updated, err := s.UpsertPlayer(p1.ID, p1.Token, "张三同学", "A1")
	if err != nil || p1Updated.ID != p1.ID || p1Updated.Nickname != "张三同学" {
		t.Fatalf("expected nickname update in place, got %+v, err=%v", p1Updated, err)
	}

	// Max leaderboard (2048)
	_ = s.RecordScore("2048", p1Updated, 1024, map[string]any{"maxTile": 256})
	_ = s.RecordScore("2048", p1Updated, 4096, map[string]any{"maxTile": 512})
	_ = s.RecordScore("2048", p2, 2048, map[string]any{"maxTile": 256})

	lbMax, err := s.Leaderboard("2048", "max", 10)
	if err != nil {
		t.Fatalf("leaderboard max: %v", err)
	}
	if len(lbMax) != 2 || lbMax[0].PlayerID != p1.ID || lbMax[0].Score != 4096 || lbMax[0].Plays != 2 {
		t.Fatalf("unexpected max leaderboard: %+v", lbMax)
	}

	// Min leaderboard (reaction)
	_ = s.RecordScore("reaction", p1Updated, 245.5, nil)
	_ = s.RecordScore("reaction", p2, 189.2, nil)
	_ = s.RecordScore("reaction", p2, 210.0, nil)

	lbMin, err := s.Leaderboard("reaction", "min", 10)
	if err != nil {
		t.Fatalf("leaderboard min: %v", err)
	}
	if len(lbMin) != 2 || lbMin[0].PlayerID != p2.ID || lbMin[0].Score != 189.2 {
		t.Fatalf("unexpected min leaderboard: %+v", lbMin)
	}

	// Multiplayer wins leaderboard
	_ = s.RecordMatch(MatchRecord{
		GameID:      "gomoku",
		RoomCode:    "1234",
		Players:     []MatchPlayer{{Seat: 0, PlayerID: p1.ID, Nickname: p1Updated.Nickname}, {Seat: 1, PlayerID: p2.ID, Nickname: p2.Nickname}},
		WinnerID:    p2.ID,
		WinnerName:  p2.Nickname,
		Summary:     "白棋五连胜",
		DurationSec: 45,
	})
	_ = s.RecordMatch(MatchRecord{
		GameID:      "gomoku",
		RoomCode:    "1235",
		Players:     []MatchPlayer{{Seat: 0, PlayerID: p1.ID, Nickname: p1Updated.Nickname}, {Seat: 1, PlayerID: p2.ID, Nickname: p2.Nickname}},
		WinnerID:    p2.ID,
		WinnerName:  p2.Nickname,
		Summary:     "黑棋五连胜",
		DurationSec: 32,
	})
	lbWins, err := s.Leaderboard("gomoku", "wins", 10)
	if err != nil {
		t.Fatalf("leaderboard wins: %v", err)
	}
	if len(lbWins) != 1 || lbWins[0].PlayerID != p2.ID || lbWins[0].Score != 2 {
		t.Fatalf("unexpected wins leaderboard: %+v", lbWins)
	}
}
