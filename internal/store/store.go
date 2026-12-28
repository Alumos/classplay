package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Player represents a classroom participant stored inside the data root.
type Player struct {
	ID        string    `json:"id"`
	Nickname  string    `json:"nickname"`
	Seat      string    `json:"seat"`
	Token     string    `json:"token,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// LeaderboardEntry is a ranked record for either solo scores or multiplayer wins.
type LeaderboardEntry struct {
	Rank       int            `json:"rank"`
	PlayerID   string         `json:"playerId"`
	Nickname   string         `json:"nickname"`
	Seat       string         `json:"seat"`
	Score      float64        `json:"score"`
	Plays      int            `json:"plays"`
	Meta       map[string]any `json:"meta,omitempty"`
	AchievedAt time.Time      `json:"achievedAt"`
}

// MatchRecord stores a completed multiplayer game summary.
type MatchRecord struct {
	ID          string          `json:"id"`
	GameID      string          `json:"gameId"`
	RoomCode    string          `json:"roomCode"`
	Players     []MatchPlayer   `json:"players"`
	WinnerID    string          `json:"winnerId"`
	WinnerName  string          `json:"winnerName"`
	Summary     string          `json:"summary"`
	DurationSec int             `json:"durationSec"`
	CreatedAt   time.Time       `json:"createdAt"`
}

// MatchPlayer describes a seat participant inside a recorded match.
type MatchPlayer struct {
	Seat     int    `json:"seat"`
	PlayerID string `json:"playerId"`
	Nickname string `json:"nickname"`
	IsBot    bool   `json:"isBot"`
}

// Store wraps pure-Go SQLite storage rooted strictly inside DataDir.
type Store struct {
	dataDir string
	dbPath  string
	db      *sql.DB
}

// Open initializes the SQLite database inside <dataDir>/classplay.db.
func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	dbPath := filepath.Join(dataDir, "classplay.db")
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)", filepath.ToSlash(dbPath))

	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite %s: %w", dbPath, err)
	}
	// SQLite performs best with a single writer connection in-process under WAL.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	s := &Store{
		dataDir: dataDir,
		dbPath:  dbPath,
		db:      db,
	}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

// DataDir returns the root directory containing all persisted data files.
func (s *Store) DataDir() string {
	return s.dataDir
}

// DBPath returns the SQLite database file path inside DataDir.
func (s *Store) DBPath() string {
	return s.dbPath
}

// Close flushes WAL and closes the database cleanly.
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE);`)
	return s.db.Close()
}

func (s *Store) migrate() error {
	schema := `
CREATE TABLE IF NOT EXISTS players (
	id TEXT PRIMARY KEY,
	nickname TEXT NOT NULL,
	seat TEXT NOT NULL DEFAULT '',
	token TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scores (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	game_id TEXT NOT NULL,
	player_id TEXT NOT NULL,
	nickname TEXT NOT NULL,
	seat TEXT NOT NULL DEFAULT '',
	score REAL NOT NULL,
	meta_json TEXT NOT NULL DEFAULT '{}',
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scores_game_score ON scores(game_id, score);
CREATE INDEX IF NOT EXISTS idx_scores_game_player ON scores(game_id, player_id);

CREATE TABLE IF NOT EXISTS matches (
	id TEXT PRIMARY KEY,
	game_id TEXT NOT NULL,
	room_code TEXT NOT NULL,
	players_json TEXT NOT NULL,
	winner_id TEXT NOT NULL DEFAULT '',
	winner_name TEXT NOT NULL DEFAULT '',
	summary TEXT NOT NULL DEFAULT '',
	duration_sec INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_game_created ON matches(game_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_game_winner ON matches(game_id, winner_id);

CREATE TABLE IF NOT EXISTS admin_account (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	username TEXT NOT NULL,
	password_salt TEXT NOT NULL,
	password_hash TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
`
	if _, err := s.db.Exec(schema); err != nil {
		return fmt.Errorf("migrate sqlite schema: %w", err)
	}
	return nil
}

func randomHex(nBytes int) string {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(buf)
}

// UpsertPlayer registers a new player or updates nickname/seat if existing ID + token matches.
func (s *Store) UpsertPlayer(id, token, nickname, seat string) (Player, error) {
	nickname = strings.TrimSpace(nickname)
	seat = strings.TrimSpace(seat)
	if nickname == "" {
		return Player{}, errors.New("昵称不能为空")
	}
	if len([]rune(nickname)) > 16 {
		return Player{}, errors.New("昵称最多 16 个字符")
	}
	if len([]rune(seat)) > 16 {
		return Player{}, errors.New("座位/班级信息最多 16 个字符")
	}

	now := time.Now().UTC()
	nowStr := now.Format(time.RFC3339Nano)

	if id != "" && token != "" {
		existing, err := s.GetPlayerByAuth(id, token)
		if err == nil {
			_, err = s.db.Exec(
				`UPDATE players SET nickname = ?, seat = ?, updated_at = ? WHERE id = ?`,
				nickname, seat, nowStr, existing.ID,
			)
			if err != nil {
				return Player{}, err
			}
			// Keep leaderboard nicknames aligned with latest player profile.
			_, _ = s.db.Exec(`UPDATE scores SET nickname = ?, seat = ? WHERE player_id = ?`, nickname, seat, existing.ID)
			existing.Nickname = nickname
			existing.Seat = seat
			existing.UpdatedAt = now
			return existing, nil
		}
	}

	newPlayer := Player{
		ID:        "p_" + randomHex(8),
		Nickname:  nickname,
		Seat:      seat,
		Token:     randomHex(16),
		CreatedAt: now,
		UpdatedAt: now,
	}
	_, err := s.db.Exec(
		`INSERT INTO players (id, nickname, seat, token, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
		newPlayer.ID, newPlayer.Nickname, newPlayer.Seat, newPlayer.Token, nowStr, nowStr,
	)
	if err != nil {
		return Player{}, err
	}
	return newPlayer, nil
}

// GetPlayerByAuth validates a player ID + token pair.
func (s *Store) GetPlayerByAuth(id, token string) (Player, error) {
	var p Player
	var createdStr, updatedStr string
	err := s.db.QueryRow(
		`SELECT id, nickname, seat, token, created_at, updated_at FROM players WHERE id = ? AND token = ?`,
		id, token,
	).Scan(&p.ID, &p.Nickname, &p.Seat, &p.Token, &createdStr, &updatedStr)
	if err != nil {
		return Player{}, err
	}
	p.CreatedAt, _ = time.Parse(time.RFC3339Nano, createdStr)
	p.UpdatedAt, _ = time.Parse(time.RFC3339Nano, updatedStr)
	return p, nil
}

// RecordScore inserts a solo game score into SQLite.
func (s *Store) RecordScore(gameID string, p Player, score float64, meta map[string]any) error {
	metaBytes := []byte("{}")
	if meta != nil {
		if b, err := json.Marshal(meta); err == nil {
			metaBytes = b
		}
	}
	_, err := s.db.Exec(
		`INSERT INTO scores (game_id, player_id, nickname, seat, score, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		gameID, p.ID, p.Nickname, p.Seat, score, string(metaBytes), time.Now().UTC().Format(time.RFC3339Nano),
	)
	return err
}

// RecordMatch persists a completed multiplayer match.
func (s *Store) RecordMatch(rec MatchRecord) error {
	if rec.ID == "" {
		rec.ID = "m_" + randomHex(8)
	}
	if rec.CreatedAt.IsZero() {
		rec.CreatedAt = time.Now().UTC()
	}
	playersBytes, err := json.Marshal(rec.Players)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(
		`INSERT INTO matches (id, game_id, room_code, players_json, winner_id, winner_name, summary, duration_sec, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		rec.ID, rec.GameID, rec.RoomCode, string(playersBytes), rec.WinnerID, rec.WinnerName, rec.Summary, rec.DurationSec, rec.CreatedAt.Format(time.RFC3339Nano),
	)
	return err
}

// Leaderboard returns top ranked players for a game based on scoreMode ("max", "min", or "wins").
func (s *Store) Leaderboard(gameID, scoreMode string, limit int) ([]LeaderboardEntry, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	switch scoreMode {
	case "wins":
		return s.leaderboardWins(gameID, limit)
	case "min":
		return s.leaderboardScores(gameID, true, limit)
	default:
		return s.leaderboardScores(gameID, false, limit)
	}
}

func (s *Store) leaderboardScores(gameID string, ascending bool, limit int) ([]LeaderboardEntry, error) {
	orderDir := "DESC"
	if ascending {
		orderDir = "ASC"
	}
	query := fmt.Sprintf(`
WITH ranked AS (
	SELECT
		player_id,
		nickname,
		seat,
		score,
		meta_json,
		created_at,
		ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY score %s, created_at ASC) AS rn,
		COUNT(*) OVER (PARTITION BY player_id) AS plays
	FROM scores
	WHERE game_id = ?
)
SELECT player_id, nickname, seat, score, plays, meta_json, created_at
FROM ranked
WHERE rn = 1
ORDER BY score %s, created_at ASC
LIMIT ?`, orderDir, orderDir)

	rows, err := s.db.Query(query, gameID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []LeaderboardEntry
	rank := 1
	for rows.Next() {
		var e LeaderboardEntry
		var metaJSON, createdStr string
		if err := rows.Scan(&e.PlayerID, &e.Nickname, &e.Seat, &e.Score, &e.Plays, &metaJSON, &createdStr); err != nil {
			return nil, err
		}
		e.Rank = rank
		rank++
		if metaJSON != "" && metaJSON != "{}" {
			_ = json.Unmarshal([]byte(metaJSON), &e.Meta)
		}
		e.AchievedAt, _ = time.Parse(time.RFC3339Nano, createdStr)
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

func (s *Store) leaderboardWins(gameID string, limit int) ([]LeaderboardEntry, error) {
	query := `
SELECT
	m.winner_id,
	COALESCE(p.nickname, MAX(m.winner_name)) AS nickname,
	COALESCE(p.seat, '') AS seat,
	COUNT(*) AS wins,
	MAX(m.created_at) AS last_win
FROM matches m
LEFT JOIN players p ON p.id = m.winner_id
WHERE m.game_id = ? AND m.winner_id != '' AND m.winner_id NOT LIKE 'bot_%'
GROUP BY m.winner_id
ORDER BY wins DESC, last_win ASC
LIMIT ?`

	rows, err := s.db.Query(query, gameID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []LeaderboardEntry
	rank := 1
	for rows.Next() {
		var e LeaderboardEntry
		var wins int
		var lastStr string
		if err := rows.Scan(&e.PlayerID, &e.Nickname, &e.Seat, &wins, &lastStr); err != nil {
			return nil, err
		}
		e.Rank = rank
		rank++
		e.Score = float64(wins)
		e.Plays = wins
		e.AchievedAt, _ = time.Parse(time.RFC3339Nano, lastStr)
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

// RecentMatches returns the latest completed matches for a game (or all games when gameID is empty).
func (s *Store) RecentMatches(gameID string, limit int) ([]MatchRecord, error) {
	if limit <= 0 || limit > 50 {
		limit = 15
	}
	var rows *sql.Rows
	var err error
	if gameID == "" {
		rows, err = s.db.Query(
			`SELECT id, game_id, room_code, players_json, winner_id, winner_name, summary, duration_sec, created_at
			 FROM matches ORDER BY created_at DESC LIMIT ?`, limit,
		)
	} else {
		rows, err = s.db.Query(
			`SELECT id, game_id, room_code, players_json, winner_id, winner_name, summary, duration_sec, created_at
			 FROM matches WHERE game_id = ? ORDER BY created_at DESC LIMIT ?`, gameID, limit,
		)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []MatchRecord
	for rows.Next() {
		var r MatchRecord
		var playersJSON, createdStr string
		if err := rows.Scan(&r.ID, &r.GameID, &r.RoomCode, &playersJSON, &r.WinnerID, &r.WinnerName, &r.Summary, &r.DurationSec, &createdStr); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(playersJSON), &r.Players)
		r.CreatedAt, _ = time.Parse(time.RFC3339Nano, createdStr)
		list = append(list, r)
	}
	return list, rows.Err()
}
