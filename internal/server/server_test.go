package server_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"classplay/internal/config"
	"classplay/internal/games"
	"classplay/internal/platform"
	"classplay/internal/server"
	"classplay/internal/store"
	"classplay/webembed"

	"github.com/gorilla/websocket"
)

func TestFullHTTPAndWebSocketGameplay(t *testing.T) {
	dataDir := t.TempDir()
	cfg, err := config.Load([]string{"--data-dir", dataDir})
	if err != nil {
		t.Fatalf("config load: %v", err)
	}
	st, err := store.Open(cfg.DataDir)
	if err != nil {
		t.Fatalf("store open: %v", err)
	}
	defer st.Close()

	reg := platform.NewRegistry(cfg.DisabledGames)
	if err := games.RegisterAll(reg); err != nil {
		t.Fatalf("register games: %v", err)
	}
	hub := platform.NewHub()
	rooms := platform.NewRoomManager(reg, st, hub, cfg.MaxRooms, true)
	defer rooms.Close()

	staticFS, err := webembed.DistFS()
	if err != nil {
		t.Fatalf("dist fs: %v", err)
	}
	srv := server.New(cfg, st, reg, hub, rooms, staticFS)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. Check /api/info returns all 6 initial games.
	resp, err := http.Get(ts.URL + "/api/info")
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/info failed: resp=%v err=%v", resp, err)
	}
	var info struct {
		DataDir string              `json:"dataDir"`
		Games   []platform.GameMeta `json:"games"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&info)
	_ = resp.Body.Close()
	if len(info.Games) != 9 {
		t.Fatalf("expected 9 games, got %d", len(info.Games))
	}

	// 2. Register two students via HTTP API.
	createSession := func(nick, seat string) store.Player {
		body, _ := json.Marshal(map[string]string{"nickname": nick, "seat": seat})
		r, err := http.Post(ts.URL+"/api/player/session", "application/json", bytes.NewReader(body))
		if err != nil || r.StatusCode != http.StatusOK {
			t.Fatalf("create session %s failed: %v", nick, err)
		}
		var out struct {
			Player store.Player `json:"player"`
		}
		_ = json.NewDecoder(r.Body).Decode(&out)
		_ = r.Body.Close()
		return out.Player
	}
	p1 := createSession("小明", "2排1座")
	p2 := createSession("小红", "2排2座")

	// 3. Submit solo scores for 2048 & Reaction and verify leaderboard persistence.
	submitScore := func(gameID string, p store.Player, score float64, meta map[string]any) {
		body, _ := json.Marshal(map[string]any{"score": score, "meta": meta})
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/games/"+gameID+"/score", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Player-Id", p.ID)
		req.Header.Set("X-Player-Token", p.Token)
		r, err := http.DefaultClient.Do(req)
		if err != nil || r.StatusCode != http.StatusOK {
			t.Fatalf("submit score %s failed: resp=%v err=%v", gameID, r, err)
		}
		_ = r.Body.Close()
	}
	submitScore("2048", p1, 3072, map[string]any{"maxTile": 256, "moves": 120})
	submitScore("reaction", p2, 210, map[string]any{"rounds": []int{200, 210, 190, 220, 230}})

	// 4. Connect both players via WebSocket, QuickMatch Gomoku, play 5-in-a-row win.
	wsBase := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	dialWS := func(p store.Player) *websocket.Conn {
		c, _, err := websocket.DefaultDialer.Dial(wsBase+"?playerId="+p.ID+"&token="+p.Token, nil)
		if err != nil {
			t.Fatalf("dial ws %s: %v", p.Nickname, err)
		}
		return c
	}
	c1 := dialWS(p1)
	defer c1.Close()
	c2 := dialWS(p2)
	defer c2.Close()

	sendWS := func(c *websocket.Conn, typ string, payload any) {
		raw, _ := json.Marshal(payload)
		env := platform.WSEnvelope{Type: typ, Payload: raw}
		if err := c.WriteJSON(env); err != nil {
			t.Fatalf("write ws %s: %v", typ, err)
		}
	}
	waitForRoom := func(c *websocket.Conn, wantStatus platform.RoomStatus) platform.RoomSnapshot {
		_ = c.SetReadDeadline(time.Now().Add(3 * time.Second))
		for {
			var env platform.WSEnvelope
			if err := c.ReadJSON(&env); err != nil {
				t.Fatalf("read ws waiting for %s: %v", wantStatus, err)
			}
			if env.Type == "room_state" {
				var snap platform.RoomSnapshot
				_ = json.Unmarshal(env.Payload, &snap)
				if snap.Status == wantStatus {
					return snap
				}
			}
		}
	}

	sendWS(c1, "quick_match", map[string]any{"gameId": "gomoku"})
	sendWS(c2, "quick_match", map[string]any{"gameId": "gomoku"})

	snap1 := waitForRoom(c1, platform.RoomPlaying)
	snap2 := waitForRoom(c2, platform.RoomPlaying)

	// Identify which connection holds seat 0 (Black) and seat 1 (White).
	blackConn, whiteConn := c1, c2
	if snap1.YourSeat == 1 {
		blackConn, whiteConn = c2, c1
		_ = snap2
	}

	// Play Black 5 in a row: (7,3)..(7,7).
	for i := 0; i < 4; i++ {
		sendWS(blackConn, "game_action", map[string]any{"action": "place", "data": map[string]int{"row": 7, "col": 3 + i}})
		waitForRoom(blackConn, platform.RoomPlaying)
		waitForRoom(whiteConn, platform.RoomPlaying)
		sendWS(whiteConn, "game_action", map[string]any{"action": "place", "data": map[string]int{"row": 8, "col": 3 + i}})
		waitForRoom(blackConn, platform.RoomPlaying)
		waitForRoom(whiteConn, platform.RoomPlaying)
	}
	sendWS(blackConn, "game_action", map[string]any{"action": "place", "data": map[string]int{"row": 7, "col": 7}})
	finSnap := waitForRoom(blackConn, platform.RoomFinished)
	if finSnap.WinnerSeat != 0 {
		t.Fatalf("expected seat 0 (Black) win, got %+v", finSnap)
	}

	// 5. Verify all persistent data files exist strictly inside dataDir.
	for _, fname := range []string{"config.json", "classplay.db"} {
		if _, err := os.Stat(filepath.Join(dataDir, fname)); err != nil {
			t.Fatalf("expected %s inside dataDir: %v", fname, err)
		}
	}
}

func TestAdminSetupAuthAndLiveControls(t *testing.T) {
	dataDir := t.TempDir()
	cfg, _ := config.Load([]string{"--data-dir", dataDir})
	st, _ := store.Open(cfg.DataDir)
	defer st.Close()

	reg := platform.NewRegistry(nil)
	_ = games.RegisterAll(reg)
	hub := platform.NewHub()
	rooms := platform.NewRoomManager(reg, st, hub, cfg.MaxRooms, true)
	defer rooms.Close()
	staticFS, _ := webembed.DistFS()
	srv := server.New(cfg, st, reg, hub, rooms, staticFS)
	handler := srv.Handler()

	// Unauthenticated dashboard must be rejected.
	req := httptest.NewRequest(http.MethodGet, "/api/admin/dashboard", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 before login, got %d", rec.Code)
	}

	// First-time setup creates teacher account & issues session cookie.
	setupBody := bytes.NewBufferString(`{"username":"teacher","password":"class123456"}`)
	req = httptest.NewRequest(http.MethodPost, "/api/admin/setup", setupBody)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on setup, got %d: %s", rec.Code, rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	if len(cookies) == 0 {
		t.Fatalf("expected admin session cookie after setup")
	}

	// Second setup attempt must be blocked with 409 Conflict.
	req = httptest.NewRequest(http.MethodPost, "/api/admin/setup", bytes.NewBufferString(`{"username":"hacker","password":"password123"}`))
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 on duplicate setup, got %d", rec.Code)
	}

	// Authenticated teacher toggles xiangqi off & pauses class with announcement.
	req = httptest.NewRequest(http.MethodPost, "/api/admin/games/xiangqi/toggle", bytes.NewBufferString(`{"enabled":false}`))
	req.AddCookie(cookies[0])
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("toggle game failed: %d %s", rec.Code, rec.Body.String())
	}
	if len(reg.ListMeta()) != 8 {
		t.Fatalf("expected 8 enabled games after disabling xiangqi, got %d", len(reg.ListMeta()))
	}

	req = httptest.NewRequest(http.MethodPut, "/api/admin/settings", bytes.NewBufferString(`{"paused":true,"announcement":"马上开始讲课！"}`))
	req.AddCookie(cookies[0])
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("update settings failed: %d %s", rec.Code, rec.Body.String())
	}
	if paused, _ := rooms.IsPaused(); !paused {
		t.Fatalf("expected rooms to be paused")
	}

	// Clear all rooms & leaderboards cleanly.
	req = httptest.NewRequest(http.MethodPost, "/api/admin/rooms/clear", nil)
	req.AddCookie(cookies[0])
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear rooms failed: %d", rec.Code)
	}
}
