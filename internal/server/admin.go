package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"classplay/internal/config"
	"classplay/internal/store"
)

const (
	adminCookieName = "classplay_admin_session"
	adminSessionTTL = 12 * time.Hour
)

type adminSession struct {
	Username  string
	ExpiresAt time.Time
}

type adminAuth struct {
	mu       sync.RWMutex
	sessions map[string]adminSession
}

func newAdminAuth() *adminAuth {
	return &adminAuth{
		sessions: make(map[string]adminSession),
	}
}

func (a *adminAuth) issue(username string) (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	token := hex.EncodeToString(buf)
	a.mu.Lock()
	a.sessions[token] = adminSession{
		Username:  username,
		ExpiresAt: time.Now().Add(adminSessionTTL),
	}
	a.mu.Unlock()
	return token, nil
}

func (a *adminAuth) verify(r *http.Request) (string, bool) {
	c, err := r.Cookie(adminCookieName)
	if err != nil || strings.TrimSpace(c.Value) == "" {
		return "", false
	}
	a.mu.RLock()
	sess, ok := a.sessions[c.Value]
	a.mu.RUnlock()
	if !ok || time.Now().After(sess.ExpiresAt) {
		if ok {
			a.revoke(c.Value)
		}
		return "", false
	}
	return sess.Username, true
}

func (a *adminAuth) revoke(token string) {
	a.mu.Lock()
	delete(a.sessions, token)
	a.mu.Unlock()
}

func (a *adminAuth) revokeAll() {
	a.mu.Lock()
	a.sessions = make(map[string]adminSession)
	a.mu.Unlock()
}

func setAdminCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     adminCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(adminSessionTTL.Seconds()),
	})
}

func clearAdminCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     adminCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func (s *Server) registerAdminRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/status", s.handleAdminStatus)
	mux.HandleFunc("POST /api/admin/setup", s.handleAdminSetup)
	mux.HandleFunc("POST /api/admin/login", s.handleAdminLogin)
	mux.HandleFunc("POST /api/admin/logout", s.handleAdminLogout)

	mux.HandleFunc("GET /api/admin/dashboard", s.requireAdmin(s.handleAdminDashboard))
	mux.HandleFunc("PUT /api/admin/settings", s.requireAdmin(s.handleAdminUpdateSettings))
	mux.HandleFunc("POST /api/admin/games/{gameId}/toggle", s.requireAdmin(s.handleAdminToggleGame))
	mux.HandleFunc("DELETE /api/admin/rooms/{code}", s.requireAdmin(s.handleAdminCloseRoom))
	mux.HandleFunc("POST /api/admin/rooms/clear", s.requireAdmin(s.handleAdminClearRooms))
	mux.HandleFunc("DELETE /api/admin/leaderboard/{gameId}", s.requireAdmin(s.handleAdminClearLeaderboard))
	mux.HandleFunc("DELETE /api/admin/leaderboard/{gameId}/player/{playerId}", s.requireAdmin(s.handleAdminDeletePlayerScore))
	mux.HandleFunc("POST /api/admin/password", s.requireAdmin(s.handleAdminChangePassword))
}

func (s *Server) requireAdmin(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, ok := s.adminAuth.verify(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "请先登录教师控场后台")
			return
		}
		next(w, r, user)
	}
}

func (s *Server) handleAdminStatus(w http.ResponseWriter, r *http.Request) {
	initialized, err := s.store.IsAdminInitialized()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询管理员状态失败")
		return
	}
	user, authed := s.adminAuth.verify(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"initialized":   initialized,
		"authenticated": authed,
		"username":      user,
	})
}

func (s *Server) handleAdminSetup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "请求参数解析失败")
		return
	}
	username, err := s.store.InitAdmin(req.Username, req.Password)
	if err != nil {
		if errors.Is(err, store.ErrAdminAlreadyInitialized) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	token, err := s.adminAuth.issue(username)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "创建管理员会话失败")
		return
	}
	setAdminCookie(w, token)
	writeJSON(w, http.StatusOK, map[string]any{
		"username": username,
		"message":  "教师管理员账号初始化成功",
	})
}

func (s *Server) handleAdminLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "请求参数解析失败")
		return
	}
	username, err := s.store.VerifyAdmin(req.Username, req.Password)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	token, err := s.adminAuth.issue(username)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "签发会话失败")
		return
	}
	setAdminCookie(w, token)
	writeJSON(w, http.StatusOK, map[string]any{
		"username": username,
	})
}

func (s *Server) handleAdminLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(adminCookieName); err == nil && c.Value != "" {
		s.adminAuth.revoke(c.Value)
	}
	clearAdminCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminDashboard(w http.ResponseWriter, _ *http.Request, username string) {
	s.cfgMu.RLock()
	cfgCopy := s.cfg
	s.cfgMu.RUnlock()

	lobby := s.rooms.LobbySnapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"username":    username,
		"dataDir":     s.store.DataDir(),
		"onlineCount": s.hub.OnlineCount(),
		"stats":       s.store.Stats(),
		"settings": map[string]any{
			"title":           cfgCopy.Title,
			"allowSpectators": cfgCopy.AllowSpectators,
			"paused":          cfgCopy.Paused,
			"pauseMessage":    cfgCopy.PauseMessage,
			"announcement":    cfgCopy.Announcement,
		},
		"games":       s.registry.ListAllAdmin(),
		"rooms":       s.rooms.ListAllRoomsAdmin(),
		"queueCounts": lobby.QueueCounts,
	})
}

func (s *Server) handleAdminUpdateSettings(w http.ResponseWriter, r *http.Request, _ string) {
	var req struct {
		Title           *string `json:"title"`
		AllowSpectators *bool   `json:"allowSpectators"`
		Paused          *bool   `json:"paused"`
		PauseMessage    *string `json:"pauseMessage"`
		Announcement    *string `json:"announcement"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "参数解析失败")
		return
	}

	s.cfgMu.Lock()
	if req.Title != nil {
		t := strings.TrimSpace(*req.Title)
		if t != "" && len([]rune(t)) <= 40 {
			s.cfg.Title = t
		}
	}
	if req.AllowSpectators != nil {
		s.cfg.AllowSpectators = *req.AllowSpectators
	}
	if req.Paused != nil {
		s.cfg.Paused = *req.Paused
	}
	if req.PauseMessage != nil {
		pm := strings.TrimSpace(*req.PauseMessage)
		if pm == "" {
			pm = config.DefaultPauseMessage
		}
		if len([]rune(pm)) > 120 {
			pm = string([]rune(pm)[:120])
		}
		s.cfg.PauseMessage = pm
	}
	if req.Announcement != nil {
		ann := strings.TrimSpace(*req.Announcement)
		if len([]rune(ann)) > 160 {
			ann = string([]rune(ann)[:160])
		}
		s.cfg.Announcement = ann
	}
	cfgSnapshot := s.cfg
	saveErr := config.Save(cfgSnapshot)
	s.cfgMu.Unlock()

	if saveErr != nil {
		writeError(w, http.StatusInternalServerError, "写入配置文件失败: "+saveErr.Error())
		return
	}

	s.rooms.ConfigureControl(
		cfgSnapshot.Title,
		cfgSnapshot.AllowSpectators,
		cfgSnapshot.Paused,
		cfgSnapshot.PauseMessage,
		cfgSnapshot.Announcement,
		true,
	)

	writeJSON(w, http.StatusOK, map[string]any{
		"settings": map[string]any{
			"title":           cfgSnapshot.Title,
			"allowSpectators": cfgSnapshot.AllowSpectators,
			"paused":          cfgSnapshot.Paused,
			"pauseMessage":    cfgSnapshot.PauseMessage,
			"announcement":    cfgSnapshot.Announcement,
		},
	})
}

func (s *Server) handleAdminToggleGame(w http.ResponseWriter, r *http.Request, _ string) {
	gameID := r.PathValue("gameId")
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "参数解析失败")
		return
	}
	if !s.registry.SetEnabled(gameID, req.Enabled) {
		writeError(w, http.StatusNotFound, "未找到对应小游戏")
		return
	}

	s.cfgMu.Lock()
	s.cfg.DisabledGames = s.registry.DisabledIDs()
	saveErr := config.Save(s.cfg)
	s.cfgMu.Unlock()
	if saveErr != nil {
		writeError(w, http.StatusInternalServerError, "保存游戏开关失败")
		return
	}

	if !req.Enabled {
		s.rooms.CloseRoomsByGame(gameID, "老师已暂时关闭该游戏")
	} else {
		s.rooms.BroadcastLobbyState()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"games": s.registry.ListAllAdmin(),
	})
}

func (s *Server) handleAdminCloseRoom(w http.ResponseWriter, r *http.Request, _ string) {
	code := strings.TrimSpace(r.PathValue("code"))
	closed := s.rooms.ForceCloseRoom(code, "老师已解散该房间")
	if !closed {
		writeError(w, http.StatusNotFound, "该房间已不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"closed": true})
}

func (s *Server) handleAdminClearRooms(w http.ResponseWriter, _ *http.Request, _ string) {
	closedRooms, clearedQueues := s.rooms.ClearAllRoomsAndQueues("老师已执行一键清场，当前房间已解散")
	writeJSON(w, http.StatusOK, map[string]any{
		"closedRooms":   closedRooms,
		"clearedQueues": clearedQueues,
	})
}

func (s *Server) handleAdminClearLeaderboard(w http.ResponseWriter, r *http.Request, _ string) {
	gameID := strings.TrimSpace(r.PathValue("gameId"))
	if gameID != "all" {
		if _, ok := s.registry.GetAny(gameID); !ok {
			writeError(w, http.StatusNotFound, "未找到该游戏")
			return
		}
	}
	if err := s.store.ClearGameData(gameID); err != nil {
		writeError(w, http.StatusInternalServerError, "清理榜单失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"cleared": gameID,
		"stats":   s.store.Stats(),
	})
}

func (s *Server) handleAdminDeletePlayerScore(w http.ResponseWriter, r *http.Request, _ string) {
	gameID := strings.TrimSpace(r.PathValue("gameId"))
	playerID := strings.TrimSpace(r.PathValue("playerId"))
	if gameID == "" || playerID == "" {
		writeError(w, http.StatusBadRequest, "参数不完整")
		return
	}
	if err := s.store.DeletePlayerGameRecords(gameID, playerID); err != nil {
		writeError(w, http.StatusInternalServerError, "删除成绩失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (s *Server) handleAdminChangePassword(w http.ResponseWriter, r *http.Request, username string) {
	var req struct {
		OldPassword string `json:"oldPassword"`
		NewPassword string `json:"newPassword"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "参数解析失败")
		return
	}
	if err := s.store.ChangeAdminPassword(username, req.OldPassword, req.NewPassword); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.adminAuth.revokeAll()
	token, err := s.adminAuth.issue(username)
	if err == nil {
		setAdminCookie(w, token)
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "管理员密码已更新"})
}
