package platform

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"sync"
	"time"

	"classplay/internal/store"
)

type queuedPlayer struct {
	Player   store.Player
	GameID   string
	Options  map[string]any
	JoinedAt time.Time
}

type room struct {
	Code         string
	GameID       string
	Module       GameModule
	HostID       string
	Status       RoomStatus
	IsPublic     bool
	IsQuickMatch bool
	Options      map[string]any
	Seats        []SeatPlayer
	Spectators   map[string]SpectatorInfo
	Engine       MatchEngine
	WinnerSeat   int
	IsDraw       bool
	Summary      string
	Chat         []ChatMessage
	CreatedAt    time.Time
	StartedAt    *time.Time
	UpdatedAt    time.Time
	RematchVotes map[string]bool
	BotSeq       int
	BotTimer     *time.Timer
	TickStop     chan struct{}
	MatchRound   int
}

// RoomManager orchestrates matchmaking queues, public/private code rooms, spectators, and bots.
type RoomManager struct {
	mu              sync.Mutex
	registry        *Registry
	store           *store.Store
	hub             *Hub
	maxRooms        int
	allowSpectators bool
	title           string
	paused          bool
	pauseMessage    string
	announcement    string
	botStepDelay    time.Duration

	rooms      map[string]*room          // code -> room
	playerRoom map[string]string         // playerID -> room code
	queues     map[string][]queuedPlayer // gameID -> FIFO queue
	stopCh     chan struct{}
}

func NewRoomManager(reg *Registry, st *store.Store, hub *Hub, maxRooms int, allowSpectators bool) *RoomManager {
	if maxRooms <= 0 {
		maxRooms = 120
	}
	rm := &RoomManager{
		registry:        reg,
		store:           st,
		hub:             hub,
		maxRooms:        maxRooms,
		allowSpectators: allowSpectators,
		botStepDelay:    650 * time.Millisecond,
		rooms:           make(map[string]*room),
		playerRoom:      make(map[string]string),
		queues:          make(map[string][]queuedPlayer),
		stopCh:          make(chan struct{}),
	}
	hub.SetCallbacks(rm.OnPlayerConnect, rm.OnPlayerDisconnect, rm.HandleWSMessage)
	go rm.cleanupLoop()
	return rm
}

// Close stops background room cleanup.
func (rm *RoomManager) Close() {
	select {
	case <-rm.stopCh:
	default:
		close(rm.stopCh)
	}
}

// SetBotStepDelay adjusts bot pacing (useful for fast unit tests).
func (rm *RoomManager) SetBotStepDelay(d time.Duration) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	rm.botStepDelay = d
}

// LobbySnapshot returns current live rooms and queue statistics.
func (rm *RoomManager) LobbySnapshot() LobbySnapshot {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	return rm.buildLobbySnapshotLocked()
}

func (rm *RoomManager) buildLobbySnapshotLocked() LobbySnapshot {
	rooms := make([]RoomSummary, 0, len(rm.rooms))
	for _, r := range rm.rooms {
		if !r.IsPublic {
			continue
		}
		meta := r.Module.Meta()
		hostName := ""
		for _, s := range r.Seats {
			if s.PlayerID == r.HostID {
				hostName = s.Nickname
				break
			}
		}
		if hostName == "" && len(r.Seats) > 0 {
			hostName = r.Seats[0].Nickname
		}
		rooms = append(rooms, RoomSummary{
			Code:           r.Code,
			GameID:         r.GameID,
			GameName:       meta.Name,
			HostID:         r.HostID,
			HostName:       hostName,
			Status:         r.Status,
			IsPublic:       r.IsPublic,
			PlayerCount:    len(r.Seats),
			MaxPlayers:     meta.MaxPlayers,
			SpectatorCount: len(r.Spectators),
			Options:        cloneMap(r.Options),
			CreatedAt:      r.CreatedAt,
		})
	}
	sort.Slice(rooms, func(i, j int) bool {
		if rooms[i].Status != rooms[j].Status {
			return rooms[i].Status == RoomWaiting
		}
		return rooms[i].CreatedAt.After(rooms[j].CreatedAt)
	})
	queueCounts := make(map[string]int, len(rm.queues))
	for gid, q := range rm.queues {
		if len(q) > 0 {
			queueCounts[gid] = len(q)
		}
	}
	return LobbySnapshot{
		OnlineCount: rm.hub.OnlineCount(),
		Rooms:       rooms,
		QueueCounts: queueCounts,
		Control:     rm.controlStateLocked(),
	}
}

func (rm *RoomManager) controlStateLocked() ControlState {
	return ControlState{
		Title:           rm.title,
		Paused:          rm.paused,
		PauseMessage:    rm.pauseMessage,
		Announcement:    rm.announcement,
		AllowSpectators: rm.allowSpectators,
		Games:           rm.registry.ListMeta(),
	}
}

// ControlState returns the current live classroom control configuration.
func (rm *RoomManager) ControlState() ControlState {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	return rm.controlStateLocked()
}

// IsPaused returns whether the teacher has paused classroom activities.
func (rm *RoomManager) IsPaused() (bool, string) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	return rm.paused, rm.pauseMessage
}

// ConfigureControl updates runtime control settings and broadcasts immediately to all online students.
func (rm *RoomManager) ConfigureControl(title string, allowSpectators, paused bool, pauseMessage, announcement string, broadcast bool) {
	rm.mu.Lock()
	rm.title = title
	rm.allowSpectators = allowSpectators
	rm.paused = paused
	rm.pauseMessage = pauseMessage
	rm.announcement = announcement
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	if broadcast {
		rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	}
}

// BroadcastLobbyState pushes the latest lobby & control snapshot to all connected students.
func (rm *RoomManager) BroadcastLobbyState() {
	rm.hub.BroadcastLobby("lobby_snapshot", rm.LobbySnapshot())
}

// ListAllRoomsAdmin returns every active room (including private code rooms) for the teacher console.
func (rm *RoomManager) ListAllRoomsAdmin() []RoomSummary {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	rooms := make([]RoomSummary, 0, len(rm.rooms))
	for _, r := range rm.rooms {
		meta := r.Module.Meta()
		hostName := ""
		for _, s := range r.Seats {
			if s.PlayerID == r.HostID {
				hostName = s.Nickname
				break
			}
		}
		if hostName == "" && len(r.Seats) > 0 {
			hostName = r.Seats[0].Nickname
		}
		rooms = append(rooms, RoomSummary{
			Code:           r.Code,
			GameID:         r.GameID,
			GameName:       meta.Name,
			HostID:         r.HostID,
			HostName:       hostName,
			Status:         r.Status,
			IsPublic:       r.IsPublic,
			PlayerCount:    len(r.Seats),
			MaxPlayers:     meta.MaxPlayers,
			SpectatorCount: len(r.Spectators),
			Options:        cloneMap(r.Options),
			CreatedAt:      r.CreatedAt,
		})
	}
	sort.Slice(rooms, func(i, j int) bool {
		return rooms[i].CreatedAt.After(rooms[j].CreatedAt)
	})
	return rooms
}

// ForceCloseRoom terminates a specific room and notifies all members/spectators.
func (rm *RoomManager) ForceCloseRoom(code, reason string) bool {
	rm.mu.Lock()
	r, ok := rm.rooms[code]
	if !ok {
		rm.mu.Unlock()
		return false
	}
	notify := rm.destroyRoomLocked(code, r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	for _, pid := range notify {
		rm.hub.Send(pid, "room_closed", map[string]string{"reason": reason})
	}
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return true
}

// CloseRoomsByGame dissolves active rooms and match queues for a disabled game.
func (rm *RoomManager) CloseRoomsByGame(gameID, reason string) int {
	rm.mu.Lock()
	var notify []string
	closed := 0
	for code, r := range rm.rooms {
		if r.GameID == gameID {
			notify = append(notify, rm.destroyRoomLocked(code, r)...)
			closed++
		}
	}
	var queuedNotify []string
	for _, qp := range rm.queues[gameID] {
		queuedNotify = append(queuedNotify, qp.Player.ID)
	}
	delete(rm.queues, gameID)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	for _, pid := range notify {
		rm.hub.Send(pid, "room_closed", map[string]string{"reason": reason})
	}
	for _, pid := range queuedNotify {
		rm.hub.Send(pid, "match_cancelled", nil)
	}
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return closed
}

// ClearAllRoomsAndQueues shuts down all active rooms and matchmaking queues (one-click classroom reset).
func (rm *RoomManager) ClearAllRoomsAndQueues(reason string) (int, int) {
	rm.mu.Lock()
	var roomNotify []string
	closedRooms := 0
	for code, r := range rm.rooms {
		roomNotify = append(roomNotify, rm.destroyRoomLocked(code, r)...)
		closedRooms++
	}
	var queuedNotify []string
	for gid, q := range rm.queues {
		for _, qp := range q {
			queuedNotify = append(queuedNotify, qp.Player.ID)
		}
		delete(rm.queues, gid)
	}
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	for _, pid := range roomNotify {
		rm.hub.Send(pid, "room_closed", map[string]string{"reason": reason})
	}
	for _, pid := range queuedNotify {
		rm.hub.Send(pid, "match_cancelled", nil)
	}
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return closedRooms, len(queuedNotify)
}

func (rm *RoomManager) destroyRoomLocked(code string, r *room) []string {
	rm.stopRoomTimersLocked(r)
	var notify []string
	for _, s := range r.Seats {
		if !s.IsBot && !s.Left && rm.playerRoom[s.PlayerID] == code {
			delete(rm.playerRoom, s.PlayerID)
			notify = append(notify, s.PlayerID)
		}
	}
	for specID := range r.Spectators {
		delete(rm.playerRoom, specID)
		notify = append(notify, specID)
	}
	delete(rm.rooms, code)
	return notify
}

func (rm *RoomManager) checkNotPausedLocked() error {
	if !rm.paused {
		return nil
	}
	msg := strings.TrimSpace(rm.pauseMessage)
	if msg == "" {
		msg = "老师已暂时锁定课堂活动"
	}
	return errors.New(msg)
}

func (rm *RoomManager) OnPlayerConnect(p store.Player) {
	rm.mu.Lock()
	activeCode := rm.playerRoom[p.ID]
	var r *room
	if activeCode != "" {
		if existing, ok := rm.rooms[activeCode]; ok {
			r = existing
			for i := range r.Seats {
				if r.Seats[i].PlayerID == p.ID && !r.Seats[i].Left {
					r.Seats[i].Online = true
					r.Seats[i].Nickname = p.Nickname
					r.Seats[i].SeatTag = p.Seat
				}
			}
			if spec, ok := r.Spectators[p.ID]; ok {
				spec.Nickname = p.Nickname
				r.Spectators[p.ID] = spec
			}
		} else {
			delete(rm.playerRoom, p.ID)
			activeCode = ""
		}
	}
	lobby := rm.buildLobbySnapshotLocked()
	var roomPushes []roomPush
	if r != nil {
		roomPushes = rm.collectRoomPushesLocked(r)
	}
	rm.mu.Unlock()

	rm.hub.Send(p.ID, "hello", map[string]any{
		"playerId":       p.ID,
		"nickname":       p.Nickname,
		"activeRoomCode": activeCode,
	})
	rm.hub.Send(p.ID, "lobby_snapshot", lobby)
	rm.dispatchRoomPushes(roomPushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
}

func (rm *RoomManager) OnPlayerDisconnect(p store.Player) {
	rm.mu.Lock()
	rm.removeFromQueuesLocked(p.ID)
	code := rm.playerRoom[p.ID]
	var roomPushes []roomPush
	if r, ok := rm.rooms[code]; ok {
		if _, isSpec := r.Spectators[p.ID]; isSpec {
			delete(r.Spectators, p.ID)
			delete(rm.playerRoom, p.ID)
		} else {
			for i := range r.Seats {
				if r.Seats[i].PlayerID == p.ID {
					r.Seats[i].Online = false
				}
			}
		}
		r.UpdatedAt = time.Now()
		roomPushes = rm.collectRoomPushesLocked(r)
	}
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.dispatchRoomPushes(roomPushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
}

func (rm *RoomManager) HandleWSMessage(p store.Player, env WSEnvelope) {
	var err error
	switch env.Type {
	case "subscribe_lobby":
		var req struct {
			GameID string `json:"gameId"`
		}
		_ = json.Unmarshal(env.Payload, &req)
		rm.hub.SetLobbySubscription(p.ID, req.GameID)
		rm.hub.Send(p.ID, "lobby_snapshot", rm.LobbySnapshot())
		return
	case "quick_match":
		var req struct {
			GameID  string         `json:"gameId"`
			Options map[string]any `json:"options"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			err = rm.QuickMatch(p, req.GameID, req.Options)
		}
	case "cancel_match":
		rm.CancelMatch(p.ID)
		return
	case "create_room":
		var req struct {
			GameID   string         `json:"gameId"`
			IsPublic *bool          `json:"isPublic"`
			Options  map[string]any `json:"options"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			isPublic := true
			if req.IsPublic != nil {
				isPublic = *req.IsPublic
			}
			_, err = rm.CreateRoom(p, req.GameID, isPublic, req.Options)
		}
	case "join_room":
		var req struct {
			Code     string `json:"code"`
			Spectate bool   `json:"spectate"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			err = rm.JoinRoom(p, strings.TrimSpace(req.Code), req.Spectate)
		}
	case "leave_room":
		rm.LeaveRoom(p.ID)
		return
	case "toggle_ready":
		err = rm.ToggleReady(p.ID)
	case "add_bot":
		err = rm.AddBot(p.ID)
	case "remove_bot":
		var req struct {
			Seat int `json:"seat"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			err = rm.RemoveBot(p.ID, req.Seat)
		}
	case "kick_player":
		var req struct {
			PlayerID string `json:"playerId"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			err = rm.KickPlayer(p.ID, req.PlayerID)
		}
	case "start_game":
		err = rm.StartGame(p.ID)
	case "rematch":
		err = rm.RequestRematch(p.ID)
	case "game_action":
		var req struct {
			Action string          `json:"action"`
			Data   json.RawMessage `json:"data"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			err = rm.HandleGameAction(p.ID, req.Action, req.Data)
		}
	case "resign":
		err = rm.HandleResign(p.ID)
	case "chat":
		var req struct {
			Text string `json:"text"`
		}
		if err = json.Unmarshal(env.Payload, &req); err == nil {
			err = rm.SendChat(p, req.Text)
		}
	default:
		err = fmt.Errorf("未知操作类型: %s", env.Type)
	}

	if err != nil {
		rm.hub.Send(p.ID, "error", map[string]string{"message": err.Error()})
	}
}

func (rm *RoomManager) CreateRoom(host store.Player, gameID string, isPublic bool, options map[string]any) (string, error) {
	mod, ok := rm.registry.Get(gameID)
	if !ok {
		return "", errors.New("未找到该游戏模块")
	}
	meta := mod.Meta()
	if meta.Kind != KindMultiplayer {
		return "", errors.New("该游戏为单人模式，无需创建房间")
	}

	rm.mu.Lock()
	if err := rm.checkNotPausedLocked(); err != nil {
		rm.mu.Unlock()
		return "", err
	}
	if len(rm.rooms) >= rm.maxRooms {
		rm.mu.Unlock()
		return "", errors.New("当前活跃房间已达上限，请稍后再试")
	}
	rm.leaveRoomLocked(host.ID)
	rm.removeFromQueuesLocked(host.ID)

	code := rm.generateRoomCodeLocked()
	normOpts := normalizeOptions(meta, options)
	now := time.Now()
	r := &room{
		Code:       code,
		GameID:     gameID,
		Module:     mod,
		HostID:     host.ID,
		Status:     RoomWaiting,
		IsPublic:   isPublic,
		Options:    normOpts,
		Seats: []SeatPlayer{{
			Seat:     0,
			PlayerID: host.ID,
			Nickname: host.Nickname,
			SeatTag:  host.Seat,
			Ready:    true,
			Online:   true,
		}},
		Spectators:   make(map[string]SpectatorInfo),
		WinnerSeat:   -1,
		CreatedAt:    now,
		UpdatedAt:    now,
		RematchVotes: make(map[string]bool),
	}
	r.addSystemChat(fmt.Sprintf("%s 创建了房间（口令 %s）", host.Nickname, code))
	rm.rooms[code] = r
	rm.playerRoom[host.ID] = code

	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return code, nil
}

func (rm *RoomManager) JoinRoom(p store.Player, code string, spectate bool) error {
	rm.mu.Lock()
	if err := rm.checkNotPausedLocked(); err != nil {
		rm.mu.Unlock()
		return err
	}
	r, ok := rm.rooms[code]
	if !ok {
		rm.mu.Unlock()
		return errors.New("房间不存在或已解散，请核对 4 位房间口令")
	}

	// Rejoin if already seated in this room.
	if existingCode := rm.playerRoom[p.ID]; existingCode == code {
		for i := range r.Seats {
			if r.Seats[i].PlayerID == p.ID && !r.Seats[i].Left {
				r.Seats[i].Online = true
				r.Seats[i].Nickname = p.Nickname
			}
		}
		pushes := rm.collectRoomPushesLocked(r)
		rm.mu.Unlock()
		rm.dispatchRoomPushes(pushes)
		return nil
	}

	rm.leaveRoomLocked(p.ID)
	rm.removeFromQueuesLocked(p.ID)

	meta := r.Module.Meta()
	joinAsSpectator := spectate || r.Status != RoomWaiting || len(r.Seats) >= meta.MaxPlayers
	if joinAsSpectator {
		if !rm.allowSpectators {
			rm.mu.Unlock()
			return errors.New("当前房间已满或正在对战，暂不允许观战")
		}
		r.Spectators[p.ID] = SpectatorInfo{PlayerID: p.ID, Nickname: p.Nickname}
		rm.playerRoom[p.ID] = code
		r.addSystemChat(fmt.Sprintf("%s 进入房间观战", p.Nickname))
	} else {
		seatIdx := len(r.Seats)
		r.Seats = append(r.Seats, SeatPlayer{
			Seat:     seatIdx,
			PlayerID: p.ID,
			Nickname: p.Nickname,
			SeatTag:  p.Seat,
			Ready:    true,
			Online:   true,
		})
		rm.playerRoom[p.ID] = code
		r.addSystemChat(fmt.Sprintf("%s 加入了房间", p.Nickname))
	}
	r.UpdatedAt = time.Now()
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) QuickMatch(p store.Player, gameID string, options map[string]any) error {
	mod, ok := rm.registry.Get(gameID)
	if !ok {
		return errors.New("未找到该游戏模块")
	}
	meta := mod.Meta()
	if meta.Kind != KindMultiplayer {
		return errors.New("单人游戏无需匹配")
	}

	rm.mu.Lock()
	if err := rm.checkNotPausedLocked(); err != nil {
		rm.mu.Unlock()
		return err
	}
	rm.leaveRoomLocked(p.ID)
	rm.removeFromQueuesLocked(p.ID)

	// For 2-4 player games (like Ludo), first try joining an open quick-match waiting room.
	if meta.MaxPlayers > 2 {
		for _, r := range rm.rooms {
			if r.GameID == gameID && r.IsQuickMatch && r.Status == RoomWaiting && len(r.Seats) < meta.MaxPlayers {
				r.Seats = append(r.Seats, SeatPlayer{
					Seat:     len(r.Seats),
					PlayerID: p.ID,
					Nickname: p.Nickname,
					SeatTag:  p.Seat,
					Ready:    true,
					Online:   true,
				})
				rm.playerRoom[p.ID] = r.Code
				r.addSystemChat(fmt.Sprintf("%s 通过快速匹配加入房间", p.Nickname))
				r.UpdatedAt = time.Now()
				pushes := rm.collectRoomPushesLocked(r)
				lobby := rm.buildLobbySnapshotLocked()
				rm.mu.Unlock()
				rm.dispatchRoomPushes(pushes)
				rm.hub.BroadcastLobby("lobby_snapshot", lobby)
				return nil
			}
		}
	}

	q := append(rm.queues[gameID], queuedPlayer{
		Player:   p,
		GameID:   gameID,
		Options:  normalizeOptions(meta, options),
		JoinedAt: time.Now(),
	})
	rm.queues[gameID] = q

	// Not enough players yet: inform the caller they are waiting in queue.
	if len(q) < meta.MinPlayers {
		queueSize := len(q)
		lobby := rm.buildLobbySnapshotLocked()
		rm.mu.Unlock()
		rm.hub.Send(p.ID, "match_queued", map[string]any{
			"gameId":    gameID,
			"queueSize": queueSize,
		})
		rm.hub.BroadcastLobby("lobby_snapshot", lobby)
		return nil
	}

	// Pop players to form a room.
	take := meta.MaxPlayers
	if take > len(q) {
		take = len(q)
	}
	picked := q[:take]
	rm.queues[gameID] = q[take:]

	// For 2-player games, randomize who gets seat 0 (Black / first player).
	if len(picked) == 2 && randBit() == 1 {
		picked[0], picked[1] = picked[1], picked[0]
	}

	code := rm.generateRoomCodeLocked()
	now := time.Now()
	seats := make([]SeatPlayer, 0, len(picked))
	for i, qp := range picked {
		seats = append(seats, SeatPlayer{
			Seat:     i,
			PlayerID: qp.Player.ID,
			Nickname: qp.Player.Nickname,
			SeatTag:  qp.Player.Seat,
			Ready:    true,
			Online:   true,
		})
	}
	r := &room{
		Code:         code,
		GameID:       gameID,
		Module:       mod,
		HostID:       seats[0].PlayerID,
		Status:       RoomWaiting,
		IsPublic:     true,
		IsQuickMatch: true,
		Options:      normalizeOptions(meta, picked[0].Options),
		Seats:        seats,
		Spectators:   make(map[string]SpectatorInfo),
		WinnerSeat:   -1,
		CreatedAt:    now,
		UpdatedAt:    now,
		RematchVotes: make(map[string]bool),
	}
	r.addSystemChat("快速匹配成功！")
	rm.rooms[code] = r
	for _, s := range seats {
		rm.playerRoom[s.PlayerID] = code
	}

	// Auto-start immediately when room hits full capacity (e.g., 2/2 for Gomoku/Weiqi).
	var scheduleBot bool
	if len(seats) == meta.MaxPlayers {
		if err := rm.startRoomMatchLocked(r); err == nil {
			scheduleBot = true
		}
	}

	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	if scheduleBot {
		rm.scheduleBotIfNeeded(code)
	}
	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) CancelMatch(playerID string) {
	rm.mu.Lock()
	rm.removeFromQueuesLocked(playerID)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.hub.Send(playerID, "match_cancelled", nil)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
}

func (rm *RoomManager) LeaveRoom(playerID string) {
	rm.mu.Lock()
	pushes, closedNotify := rm.leaveRoomLocked(playerID)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.hub.Send(playerID, "room_closed", map[string]string{"reason": "你已离开房间"})
	for _, pid := range closedNotify {
		if pid != playerID {
			rm.hub.Send(pid, "room_closed", map[string]string{"reason": "房间已解散"})
		}
	}
	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
}

func (rm *RoomManager) leaveRoomLocked(playerID string) ([]roomPush, []string) {
	code, ok := rm.playerRoom[playerID]
	if !ok {
		return nil, nil
	}
	delete(rm.playerRoom, playerID)
	r, exists := rm.rooms[code]
	if !exists {
		return nil, nil
	}

	if _, isSpec := r.Spectators[playerID]; isSpec {
		delete(r.Spectators, playerID)
		r.UpdatedAt = time.Now()
		return rm.collectRoomPushesLocked(r), nil
	}

	seatIdx := -1
	var leaver SeatPlayer
	for i, s := range r.Seats {
		if s.PlayerID == playerID {
			seatIdx = i
			leaver = s
			break
		}
	}
	if seatIdx == -1 {
		return nil, nil
	}

	// If currently playing, leaving counts as resigning for 2-player games or marks offline.
	if r.Status == RoomPlaying && r.Engine != nil {
		if res, err := r.Engine.HandleResign(seatIdx); err == nil && res.Finished {
			rm.finishMatchLocked(r, res)
		}
		r.addSystemChat(fmt.Sprintf("%s 离开了房间", leaver.Nickname))
	}

	// Remove player from seat list if waiting/finished, or mark offline & left if still playing multi-player.
	if r.Status != RoomPlaying {
		r.Seats = append(r.Seats[:seatIdx], r.Seats[seatIdx+1:]...)
		for i := range r.Seats {
			r.Seats[i].Seat = i
		}
		delete(r.RematchVotes, playerID)
		r.addSystemChat(fmt.Sprintf("%s 离开了房间", leaver.Nickname))
	} else {
		r.Seats[seatIdx].Online = false
		r.Seats[seatIdx].Left = true
	}

	// Count remaining human seats still in this room.
	humanCount := 0
	var nextHost string
	for _, s := range r.Seats {
		if !s.IsBot && !s.Left && (r.Status != RoomPlaying || s.Online) {
			humanCount++
			if nextHost == "" {
				nextHost = s.PlayerID
			}
		}
	}
	if humanCount == 0 {
		// Dissolve room if no humans remain.
		rm.stopRoomTimersLocked(r)
		var notify []string
		for specID := range r.Spectators {
			delete(rm.playerRoom, specID)
			notify = append(notify, specID)
		}
		for _, s := range r.Seats {
			if !s.IsBot && !s.Left && rm.playerRoom[s.PlayerID] == code {
				delete(rm.playerRoom, s.PlayerID)
				notify = append(notify, s.PlayerID)
			}
		}
		delete(rm.rooms, code)
		return nil, notify
	}

	if r.HostID == playerID && nextHost != "" {
		r.HostID = nextHost
		r.addSystemChat("房主已自动移交")
	}
	r.UpdatedAt = time.Now()
	return rm.collectRoomPushesLocked(r), nil
}

func (rm *RoomManager) ToggleReady(playerID string) error {
	rm.mu.Lock()
	r, err := rm.roomForPlayerLocked(playerID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.Status != RoomWaiting {
		rm.mu.Unlock()
		return errors.New("对局已开始")
	}
	for i := range r.Seats {
		if r.Seats[i].PlayerID == playerID {
			r.Seats[i].Ready = !r.Seats[i].Ready
			break
		}
	}
	pushes := rm.collectRoomPushesLocked(r)
	rm.mu.Unlock()
	rm.dispatchRoomPushes(pushes)
	return nil
}

func (rm *RoomManager) AddBot(hostID string) error {
	rm.mu.Lock()
	r, err := rm.roomForPlayerLocked(hostID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.HostID != hostID {
		rm.mu.Unlock()
		return errors.New("只有房主可以添加电脑机器人")
	}
	if r.Status != RoomWaiting {
		rm.mu.Unlock()
		return errors.New("对局开始后无法添加机器人")
	}
	meta := r.Module.Meta()
	if !meta.SupportsBot {
		rm.mu.Unlock()
		return errors.New("当前游戏暂不支持电脑补位")
	}
	if len(r.Seats) >= meta.MaxPlayers {
		rm.mu.Unlock()
		return errors.New("房间座位已满")
	}
	r.BotSeq++
	botNames := []string{"机器人小飞", "机器人大白", "机器人阿智", "机器人闪电"}
	name := botNames[(r.BotSeq-1)%len(botNames)]
	r.Seats = append(r.Seats, SeatPlayer{
		Seat:     len(r.Seats),
		PlayerID: fmt.Sprintf("bot_%s_%d", r.Code, r.BotSeq),
		Nickname: name,
		IsBot:    true,
		Ready:    true,
		Online:   true,
	})
	r.addSystemChat(fmt.Sprintf("已添加 %s", name))
	r.UpdatedAt = time.Now()
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) RemoveBot(hostID string, seat int) error {
	rm.mu.Lock()
	r, err := rm.roomForPlayerLocked(hostID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.HostID != hostID {
		rm.mu.Unlock()
		return errors.New("只有房主可以移除机器人")
	}
	if r.Status != RoomWaiting {
		rm.mu.Unlock()
		return errors.New("对局开始后无法移除机器人")
	}
	if seat < 0 || seat >= len(r.Seats) || !r.Seats[seat].IsBot {
		rm.mu.Unlock()
		return errors.New("该座位不是机器人")
	}
	name := r.Seats[seat].Nickname
	r.Seats = append(r.Seats[:seat], r.Seats[seat+1:]...)
	for i := range r.Seats {
		r.Seats[i].Seat = i
	}
	r.addSystemChat(fmt.Sprintf("已移除 %s", name))
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) KickPlayer(hostID, targetID string) error {
	rm.mu.Lock()
	r, err := rm.roomForPlayerLocked(hostID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.HostID != hostID {
		rm.mu.Unlock()
		return errors.New("只有房主可以请出玩家")
	}
	if r.Status != RoomWaiting {
		rm.mu.Unlock()
		return errors.New("对局进行中无法请出玩家")
	}
	if targetID == hostID {
		rm.mu.Unlock()
		return errors.New("不能请出自己")
	}
	idx := -1
	var target SeatPlayer
	for i, s := range r.Seats {
		if s.PlayerID == targetID {
			idx = i
			target = s
			break
		}
	}
	if idx == -1 {
		rm.mu.Unlock()
		return errors.New("未找到该玩家")
	}
	r.Seats = append(r.Seats[:idx], r.Seats[idx+1:]...)
	for i := range r.Seats {
		r.Seats[i].Seat = i
	}
	delete(rm.playerRoom, targetID)
	r.addSystemChat(fmt.Sprintf("%s 已被房主请出房间", target.Nickname))
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.hub.Send(targetID, "room_closed", map[string]string{"reason": "你已被房主请出房间"})
	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) StartGame(hostID string) error {
	rm.mu.Lock()
	if err := rm.checkNotPausedLocked(); err != nil {
		rm.mu.Unlock()
		return err
	}
	r, err := rm.roomForPlayerLocked(hostID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.HostID != hostID {
		rm.mu.Unlock()
		return errors.New("只有房主可以开始游戏")
	}
	if r.Status != RoomWaiting {
		rm.mu.Unlock()
		return errors.New("当前状态无法开始游戏")
	}
	meta := r.Module.Meta()
	if len(r.Seats) < meta.MinPlayers {
		rm.mu.Unlock()
		return fmt.Errorf("至少需要 %d 位玩家才能开始", meta.MinPlayers)
	}
	for _, s := range r.Seats {
		if !s.Ready && !s.IsBot && s.PlayerID != r.HostID {
			rm.mu.Unlock()
			return fmt.Errorf("请等待 %s 点击准备", s.Nickname)
		}
	}
	if err := rm.startRoomMatchLocked(r); err != nil {
		rm.mu.Unlock()
		return err
	}
	code := r.Code
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.scheduleBotIfNeeded(code)
	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) startRoomMatchLocked(r *room) error {
	rm.stopRoomTimersLocked(r)
	engine, err := r.Module.NewMatch(r.Seats, r.Options)
	if err != nil {
		return err
	}
	now := time.Now()
	r.Engine = engine
	r.Status = RoomPlaying
	r.WinnerSeat = -1
	r.IsDraw = false
	r.Summary = ""
	r.StartedAt = &now
	r.UpdatedAt = now
	r.RematchVotes = make(map[string]bool)
	r.MatchRound++
	r.addSystemChat(fmt.Sprintf("第 %d 局开始！祝大家玩得开心", r.MatchRound))
	if _, ok := engine.(TickerEngine); ok {
		stopCh := make(chan struct{})
		r.TickStop = stopCh
		go rm.runRoomTicker(r.Code, stopCh)
	}
	return nil
}

func (rm *RoomManager) stopRoomTimersLocked(r *room) {
	if r.BotTimer != nil {
		r.BotTimer.Stop()
		r.BotTimer = nil
	}
	if r.TickStop != nil {
		close(r.TickStop)
		r.TickStop = nil
	}
}

func (rm *RoomManager) runRoomTicker(code string, stopCh chan struct{}) {
	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-stopCh:
			return
		case <-rm.stopCh:
			return
		case now := <-ticker.C:
			rm.handleRoomTick(code, now)
		}
	}
}

func (rm *RoomManager) handleRoomTick(code string, now time.Time) {
	rm.mu.Lock()
	r, ok := rm.rooms[code]
	if !ok || r.Status != RoomPlaying || r.Engine == nil {
		rm.mu.Unlock()
		return
	}
	te, ok := r.Engine.(TickerEngine)
	if !ok {
		rm.mu.Unlock()
		return
	}
	res, changed := te.OnTick(now)
	if !changed && !res.Finished {
		rm.mu.Unlock()
		return
	}
	if res.Event != "" {
		r.addSystemChat(res.Event)
	}
	var finished bool
	if res.Finished {
		rm.finishMatchLocked(r, res)
		finished = true
	}
	r.UpdatedAt = now
	pushes := rm.collectRoomPushesLocked(r)
	var lobby LobbySnapshot
	if finished {
		lobby = rm.buildLobbySnapshotLocked()
	}
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	if finished {
		rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	}
}

func (rm *RoomManager) RequestRematch(playerID string) error {
	rm.mu.Lock()
	if err := rm.checkNotPausedLocked(); err != nil {
		rm.mu.Unlock()
		return err
	}
	r, err := rm.roomForPlayerLocked(playerID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.Status != RoomFinished {
		rm.mu.Unlock()
		return errors.New("对局尚未结束")
	}
	isSeated := false
	for _, s := range r.Seats {
		if s.PlayerID == playerID && !s.Left {
			isSeated = true
			break
		}
	}
	if !isSeated {
		rm.mu.Unlock()
		return errors.New("观战者无法发起再来一局")
	}

	r.RematchVotes[playerID] = true
	allHumansVoted := true
	activeSeatsCount := 0
	for _, s := range r.Seats {
		if s.Left {
			continue
		}
		activeSeatsCount++
		if !s.IsBot && !r.RematchVotes[s.PlayerID] {
			allHumansVoted = false
			break
		}
	}

	var started bool
	if allHumansVoted && activeSeatsCount >= r.Module.Meta().MinPlayers {
		// Drop players who left mid-match before rotating seats for the new round.
		kept := make([]SeatPlayer, 0, activeSeatsCount)
		for _, s := range r.Seats {
			if !s.Left {
				kept = append(kept, s)
			}
		}
		r.Seats = kept
		// Rotate seats so Black/White or turn order alternates fairly each rematch.
		if len(r.Seats) >= 2 {
			first := r.Seats[0]
			r.Seats = append(r.Seats[1:], first)
			for i := range r.Seats {
				r.Seats[i].Seat = i
			}
		}
		if err := rm.startRoomMatchLocked(r); err != nil {
			rm.mu.Unlock()
			return err
		}
		started = true
	}
	code := r.Code
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	if started {
		rm.scheduleBotIfNeeded(code)
	}
	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) HandleGameAction(playerID, actionType string, payload json.RawMessage) error {
	rm.mu.Lock()
	if err := rm.checkNotPausedLocked(); err != nil {
		rm.mu.Unlock()
		return err
	}
	r, err := rm.roomForPlayerLocked(playerID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.Status != RoomPlaying || r.Engine == nil {
		rm.mu.Unlock()
		return errors.New("对局未在进行中")
	}
	seat := -1
	for _, s := range r.Seats {
		if s.PlayerID == playerID {
			seat = s.Seat
			break
		}
	}
	if seat == -1 {
		rm.mu.Unlock()
		return errors.New("观战者不能操作棋局")
	}
	res, err := r.Engine.HandleAction(seat, actionType, payload)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if res.Event != "" {
		r.addSystemChat(res.Event)
	}
	var lobbyUpdated bool
	if res.Finished {
		rm.finishMatchLocked(r, res)
		lobbyUpdated = true
	}
	r.UpdatedAt = time.Now()
	code := r.Code
	pushes := rm.collectRoomPushesLocked(r)
	var lobby LobbySnapshot
	if lobbyUpdated {
		lobby = rm.buildLobbySnapshotLocked()
	}
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	if lobbyUpdated {
		rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	} else {
		rm.scheduleBotIfNeeded(code)
	}
	return nil
}

func (rm *RoomManager) HandleResign(playerID string) error {
	rm.mu.Lock()
	r, err := rm.roomForPlayerLocked(playerID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if r.Status != RoomPlaying || r.Engine == nil {
		rm.mu.Unlock()
		return errors.New("当前没有进行中的对局")
	}
	seat := -1
	for _, s := range r.Seats {
		if s.PlayerID == playerID {
			seat = s.Seat
			break
		}
	}
	if seat == -1 {
		rm.mu.Unlock()
		return errors.New("观战者不能认输")
	}
	res, err := r.Engine.HandleResign(seat)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	if res.Finished {
		rm.finishMatchLocked(r, res)
	}
	pushes := rm.collectRoomPushesLocked(r)
	lobby := rm.buildLobbySnapshotLocked()
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	return nil
}

func (rm *RoomManager) SendChat(p store.Player, text string) error {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	if len([]rune(text)) > 120 {
		text = string([]rune(text)[:120])
	}
	rm.mu.Lock()
	r, err := rm.roomForPlayerLocked(p.ID)
	if err != nil {
		rm.mu.Unlock()
		return err
	}
	r.Chat = append(r.Chat, ChatMessage{
		ID:        fmt.Sprintf("%d", time.Now().UnixNano()),
		PlayerID:  p.ID,
		Nickname:  p.Nickname,
		Text:      text,
		Timestamp: time.Now(),
	})
	if len(r.Chat) > 40 {
		r.Chat = r.Chat[len(r.Chat)-40:]
	}
	pushes := rm.collectRoomPushesLocked(r)
	rm.mu.Unlock()
	rm.dispatchRoomPushes(pushes)
	return nil
}

func (rm *RoomManager) scheduleBotIfNeeded(code string) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	r, ok := rm.rooms[code]
	if !ok || r.Status != RoomPlaying || r.Engine == nil {
		return
	}
	turn := r.Engine.CurrentTurnSeat()
	if turn < 0 || turn >= len(r.Seats) || !r.Seats[turn].IsBot {
		return
	}
	if r.BotTimer != nil {
		r.BotTimer.Stop()
	}
	delay := rm.botStepDelay
	// Keep fast test delays (<= 50ms) unaffected while honoring game-specific human-paced delays in live play.
	if delay > 50*time.Millisecond {
		if dp, ok := r.Engine.(BotDelayProvider); ok {
			if custom := dp.NextBotDelay(); custom > 0 {
				delay = custom
			}
		}
	}
	r.BotTimer = time.AfterFunc(delay, func() {
		rm.runBotTurn(code)
	})
}

func (rm *RoomManager) runBotTurn(code string) {
	rm.mu.Lock()
	r, ok := rm.rooms[code]
	if !ok || r.Status != RoomPlaying || r.Engine == nil {
		rm.mu.Unlock()
		return
	}
	turn := r.Engine.CurrentTurnSeat()
	if turn < 0 || turn >= len(r.Seats) || !r.Seats[turn].IsBot {
		rm.mu.Unlock()
		return
	}
	res, acted, err := r.Engine.RunBotStep(turn)
	if err != nil || !acted {
		rm.mu.Unlock()
		return
	}
	if res.Event != "" {
		r.addSystemChat(res.Event)
	}
	var finished bool
	if res.Finished {
		rm.finishMatchLocked(r, res)
		finished = true
	}
	r.UpdatedAt = time.Now()
	pushes := rm.collectRoomPushesLocked(r)
	var lobby LobbySnapshot
	if finished {
		lobby = rm.buildLobbySnapshotLocked()
	}
	rm.mu.Unlock()

	rm.dispatchRoomPushes(pushes)
	if finished {
		rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	} else {
		rm.scheduleBotIfNeeded(code)
	}
}

func (rm *RoomManager) finishMatchLocked(r *room, res ActionResult) {
	rm.stopRoomTimersLocked(r)
	r.Status = RoomFinished
	r.WinnerSeat = res.WinnerSeat
	r.IsDraw = res.IsDraw
	r.Summary = res.Summary
	if res.Summary != "" {
		r.addSystemChat("对局结束：" + res.Summary)
	}

	var winnerID, winnerName string
	if !res.IsDraw && res.WinnerSeat >= 0 && res.WinnerSeat < len(r.Seats) {
		winnerID = r.Seats[res.WinnerSeat].PlayerID
		winnerName = r.Seats[res.WinnerSeat].Nickname
	}
	durationSec := 0
	if r.StartedAt != nil {
		durationSec = int(time.Since(*r.StartedAt).Seconds())
	}
	if rm.store != nil {
		players := make([]store.MatchPlayer, 0, len(r.Seats))
		for _, s := range r.Seats {
			players = append(players, store.MatchPlayer{
				Seat:     s.Seat,
				PlayerID: s.PlayerID,
				Nickname: s.Nickname,
				IsBot:    s.IsBot,
			})
		}
		_ = rm.store.RecordMatch(store.MatchRecord{
			GameID:      r.GameID,
			RoomCode:    r.Code,
			Players:     players,
			WinnerID:    winnerID,
			WinnerName:  winnerName,
			Summary:     res.Summary,
			DurationSec: durationSec,
		})
	}
}

type roomPush struct {
	playerID string
	snapshot RoomSnapshot
}

func (rm *RoomManager) collectRoomPushesLocked(r *room) []roomPush {
	meta := r.Module.Meta()
	specs := make([]SpectatorInfo, 0, len(r.Spectators))
	for _, sp := range r.Spectators {
		specs = append(specs, sp)
	}
	sort.Slice(specs, func(i, j int) bool { return specs[i].Nickname < specs[j].Nickname })

	seatsCopy := make([]SeatPlayer, len(r.Seats))
	copy(seatsCopy, r.Seats)

	chatCopy := make([]ChatMessage, len(r.Chat))
	copy(chatCopy, r.Chat)

	votes := make([]string, 0, len(r.RematchVotes))
	for pid := range r.RematchVotes {
		votes = append(votes, pid)
	}
	sort.Strings(votes)

	base := RoomSnapshot{
		Code:         r.Code,
		GameID:       r.GameID,
		GameName:     meta.Name,
		HostID:       r.HostID,
		Status:       r.Status,
		IsPublic:     r.IsPublic,
		MinPlayers:   meta.MinPlayers,
		MaxPlayers:   meta.MaxPlayers,
		SupportsBot:  meta.SupportsBot,
		Options:      cloneMap(r.Options),
		Seats:        seatsCopy,
		Spectators:   specs,
		WinnerSeat:   r.WinnerSeat,
		IsDraw:       r.IsDraw,
		Summary:      r.Summary,
		Chat:         chatCopy,
		StartedAt:    r.StartedAt,
		RematchVotes: votes,
	}

	var pushes []roomPush
	for _, s := range r.Seats {
		// Never push room_state back to bots or players who explicitly left this room.
		if s.IsBot || s.Left || rm.playerRoom[s.PlayerID] != r.Code {
			continue
		}
		snap := base
		snap.YourSeat = s.Seat
		snap.IsSpectator = false
		if r.Engine != nil {
			snap.GameState = r.Engine.StateFor(s.Seat)
		}
		pushes = append(pushes, roomPush{playerID: s.PlayerID, snapshot: snap})
	}
	for specID := range r.Spectators {
		snap := base
		snap.YourSeat = -1
		snap.IsSpectator = true
		if r.Engine != nil {
			snap.GameState = r.Engine.StateFor(-1)
		}
		pushes = append(pushes, roomPush{playerID: specID, snapshot: snap})
	}
	return pushes
}

func (rm *RoomManager) dispatchRoomPushes(pushes []roomPush) {
	for _, item := range pushes {
		rm.hub.Send(item.playerID, "room_state", item.snapshot)
	}
}

func (rm *RoomManager) roomForPlayerLocked(playerID string) (*room, error) {
	code, ok := rm.playerRoom[playerID]
	if !ok {
		return nil, errors.New("你当前不在任何房间中")
	}
	r, ok := rm.rooms[code]
	if !ok {
		delete(rm.playerRoom, playerID)
		return nil, errors.New("房间已不存在")
	}
	return r, nil
}

func (rm *RoomManager) removeFromQueuesLocked(playerID string) {
	for gid, q := range rm.queues {
		filtered := q[:0]
		for _, item := range q {
			if item.Player.ID != playerID {
				filtered = append(filtered, item)
			}
		}
		if len(filtered) == 0 {
			delete(rm.queues, gid)
		} else {
			rm.queues[gid] = filtered
		}
	}
}

func (rm *RoomManager) generateRoomCodeLocked() string {
	for i := 0; i < 200; i++ {
		n, err := rand.Int(rand.Reader, big.NewInt(9000))
		if err != nil {
			continue
		}
		code := fmt.Sprintf("%04d", 1000+n.Int64())
		if _, exists := rm.rooms[code]; !exists {
			return code
		}
	}
	return fmt.Sprintf("%04d", 1000+time.Now().UnixNano()%9000)
}

func (rm *RoomManager) cleanupLoop() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-rm.stopCh:
			return
		case <-ticker.C:
			rm.cleanupStaleRooms()
		}
	}
}

func (rm *RoomManager) cleanupStaleRooms() {
	rm.mu.Lock()
	now := time.Now()
	changed := false
	for code, r := range rm.rooms {
		allOffline := true
		for _, s := range r.Seats {
			if !s.IsBot && s.Online {
				allOffline = false
				break
			}
		}
		idleLimit := 20 * time.Minute
		if allOffline {
			idleLimit = 2 * time.Minute
		}
		if now.Sub(r.UpdatedAt) > idleLimit {
			rm.stopRoomTimersLocked(r)
			for _, s := range r.Seats {
				if !s.IsBot {
					delete(rm.playerRoom, s.PlayerID)
				}
			}
			for sid := range r.Spectators {
				delete(rm.playerRoom, sid)
			}
			delete(rm.rooms, code)
			changed = true
		}
	}
	var lobby LobbySnapshot
	if changed {
		lobby = rm.buildLobbySnapshotLocked()
	}
	rm.mu.Unlock()
	if changed {
		rm.hub.BroadcastLobby("lobby_snapshot", lobby)
	}
}

func (r *room) addSystemChat(text string) {
	r.Chat = append(r.Chat, ChatMessage{
		ID:        fmt.Sprintf("sys_%d", time.Now().UnixNano()),
		Nickname:  "系统",
		Text:      text,
		System:    true,
		Timestamp: time.Now(),
	})
	if len(r.Chat) > 40 {
		r.Chat = r.Chat[len(r.Chat)-40:]
	}
}

func normalizeOptions(meta GameMeta, raw map[string]any) map[string]any {
	out := make(map[string]any, len(meta.Options))
	for _, spec := range meta.Options {
		out[spec.Key] = spec.Default
	}
	for k, v := range raw {
		out[k] = v
	}
	return out
}

func cloneMap(src map[string]any) map[string]any {
	if len(src) == 0 {
		return nil
	}
	dst := make(map[string]any, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}

func randBit() int64 {
	n, err := rand.Int(rand.Reader, big.NewInt(2))
	if err != nil {
		return time.Now().UnixNano() % 2
	}
	return n.Int64()
}
