package platform

import (
	"encoding/json"
	"time"
)

type GameKind string

const (
	KindSolo        GameKind = "solo"
	KindMultiplayer GameKind = "multiplayer"
)

type ScoreMode string

const (
	ScoreModeMax  ScoreMode = "max"
	ScoreModeMin  ScoreMode = "min"
	ScoreModeWins ScoreMode = "wins"
)

type OptionChoice struct {
	Label string `json:"label"`
	Value any    `json:"value"`
}

type GameOptionSpec struct {
	Key     string         `json:"key"`
	Label   string         `json:"label"`
	Type    string         `json:"type"` // "select" | "boolean"
	Default any            `json:"default"`
	Choices []OptionChoice `json:"choices,omitempty"`
}

// GameMeta describes a registered game for both backend orchestration and frontend menu rendering.
type GameMeta struct {
	ID          string           `json:"id"`
	Name        string           `json:"name"`
	Subtitle    string           `json:"subtitle"`
	Description string           `json:"description"`
	Category    string           `json:"category"` // "puzzle" | "reflex" | "board"
	Kind        GameKind         `json:"kind"`
	ScoreMode   ScoreMode        `json:"scoreMode"`
	ScoreUnit   string           `json:"scoreUnit"`
	MinPlayers  int              `json:"minPlayers"`
	MaxPlayers  int              `json:"maxPlayers"`
	SupportsBot bool             `json:"supportsBot"`
	Tags        []string         `json:"tags"`
	Options     []GameOptionSpec `json:"options,omitempty"`
}

// SeatPlayer identifies a seated participant inside a multiplayer match.
type SeatPlayer struct {
	Seat     int    `json:"seat"`
	PlayerID string `json:"playerId"`
	Nickname string `json:"nickname"`
	SeatTag  string `json:"seatTag,omitempty"`
	IsBot    bool   `json:"isBot"`
	Ready    bool   `json:"ready"`
	Online   bool   `json:"online"`
	Left     bool   `json:"left,omitempty"`
}

// SpectatorInfo identifies a player currently watching a match.
type SpectatorInfo struct {
	PlayerID string `json:"playerId"`
	Nickname string `json:"nickname"`
}

// ChatMessage is an ephemeral in-room message.
type ChatMessage struct {
	ID        string    `json:"id"`
	PlayerID  string    `json:"playerId"`
	Nickname  string    `json:"nickname"`
	Text      string    `json:"text"`
	System    bool      `json:"system,omitempty"`
	Timestamp time.Time `json:"timestamp"`
}

// ActionResult is returned by a multiplayer MatchEngine after applying a move.
type ActionResult struct {
	Finished   bool   `json:"finished"`
	WinnerSeat int    `json:"winnerSeat"` // -1 when ongoing or draw
	IsDraw     bool   `json:"isDraw"`
	Summary    string `json:"summary"`
	Event      string `json:"event,omitempty"`
}

// MatchEngine is the server-authoritative state machine for a single multiplayer match.
type MatchEngine interface {
	StateFor(viewerSeat int) any
	HandleAction(seat int, actionType string, payload json.RawMessage) (ActionResult, error)
	CurrentTurnSeat() int
	RunBotStep(seat int) (ActionResult, bool, error)
	HandleResign(seat int) (ActionResult, error)
}

// TickerEngine is an optional interface for matches requiring periodic 1-second server ticks (e.g. round timers).
type TickerEngine interface {
	OnTick(now time.Time) (ActionResult, bool)
}

// BotDelayProvider is an optional interface for matches whose bots should wait for client animations/thinking time.
type BotDelayProvider interface {
	NextBotDelay() time.Duration
}

// GameModule is the plugin interface every mini-game implements.
type GameModule interface {
	Meta() GameMeta
	ValidateSoloScore(score float64, meta map[string]any) (float64, map[string]any, error)
	NewMatch(players []SeatPlayer, options map[string]any) (MatchEngine, error)
}

// WSEnvelope is the standard JSON frame sent over WebSocket.
type WSEnvelope struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

// RoomStatus describes lifecycle of a multiplayer room.
type RoomStatus string

const (
	RoomWaiting  RoomStatus = "waiting"
	RoomPlaying  RoomStatus = "playing"
	RoomFinished RoomStatus = "finished"
)

// RoomSummary is the public listing item shown in the lobby room browser.
type RoomSummary struct {
	Code           string         `json:"code"`
	GameID         string         `json:"gameId"`
	GameName       string         `json:"gameName"`
	HostID         string         `json:"hostId"`
	HostName       string         `json:"hostName"`
	Status         RoomStatus     `json:"status"`
	IsPublic       bool           `json:"isPublic"`
	PlayerCount    int            `json:"playerCount"`
	MaxPlayers     int            `json:"maxPlayers"`
	SpectatorCount int            `json:"spectatorCount"`
	Options        map[string]any `json:"options,omitempty"`
	CreatedAt      time.Time      `json:"createdAt"`
}

// RoomSnapshot is the full per-viewer room payload pushed to room members and spectators.
type RoomSnapshot struct {
	Code         string          `json:"code"`
	GameID       string          `json:"gameId"`
	GameName     string          `json:"gameName"`
	HostID       string          `json:"hostId"`
	Status       RoomStatus      `json:"status"`
	IsPublic     bool            `json:"isPublic"`
	MinPlayers   int             `json:"minPlayers"`
	MaxPlayers   int             `json:"maxPlayers"`
	SupportsBot  bool            `json:"supportsBot"`
	Options      map[string]any  `json:"options,omitempty"`
	Seats        []SeatPlayer    `json:"seats"`
	Spectators   []SpectatorInfo `json:"spectators"`
	YourSeat     int             `json:"yourSeat"` // -1 if spectator
	IsSpectator  bool            `json:"isSpectator"`
	WinnerSeat   int             `json:"winnerSeat"` // -1 if none/draw
	IsDraw       bool            `json:"isDraw"`
	Summary      string          `json:"summary,omitempty"`
	Chat         []ChatMessage   `json:"chat"`
	GameState    any             `json:"gameState,omitempty"`
	StartedAt    *time.Time      `json:"startedAt,omitempty"`
	RematchVotes []string        `json:"rematchVotes,omitempty"`
}

// ControlState holds live classroom controls managed by the teacher console.
type ControlState struct {
	Title           string     `json:"title"`
	Paused          bool       `json:"paused"`
	PauseMessage    string     `json:"pauseMessage"`
	Announcement    string     `json:"announcement"`
	AllowSpectators bool       `json:"allowSpectators"`
	Games           []GameMeta `json:"games"`
}

// LobbySnapshot describes live online count, open rooms, queue statistics, and teacher controls.
type LobbySnapshot struct {
	OnlineCount int            `json:"onlineCount"`
	Rooms       []RoomSummary  `json:"rooms"`
	QueueCounts map[string]int `json:"queueCounts"`
	Control     ControlState   `json:"control"`
}
