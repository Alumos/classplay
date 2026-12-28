package server

import (
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"

	"classplay/internal/config"
	"classplay/internal/netinfo"
	"classplay/internal/platform"
	"classplay/internal/store"

	"github.com/gorilla/websocket"
)

type Server struct {
	cfgMu     sync.RWMutex
	cfg       config.AppConfig
	store     *store.Store
	registry  *platform.Registry
	hub       *platform.Hub
	rooms     *platform.RoomManager
	staticFS  fs.FS
	upgrader  websocket.Upgrader
	adminAuth *adminAuth
}

func New(
	cfg config.AppConfig,
	st *store.Store,
	reg *platform.Registry,
	hub *platform.Hub,
	rooms *platform.RoomManager,
	staticFS fs.FS,
) *Server {
	rooms.ConfigureControl(
		cfg.Title,
		cfg.AllowSpectators,
		cfg.Paused,
		cfg.PauseMessage,
		cfg.Announcement,
		false,
	)
	return &Server{
		cfg:       cfg,
		store:     st,
		registry:  reg,
		hub:       hub,
		rooms:     rooms,
		staticFS:  staticFS,
		adminAuth: newAdminAuth(),
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			// Classroom LAN access comes from diverse LAN IPs/hostnames over HTTP.
			CheckOrigin: func(_ *http.Request) bool { return true },
		},
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/info", s.handleInfo)
	mux.HandleFunc("GET /api/games", s.handleGames)
	mux.HandleFunc("GET /api/lobby", s.handleLobby)
	mux.HandleFunc("POST /api/player/session", s.handlePlayerSession)
	mux.HandleFunc("GET /api/games/{gameId}/leaderboard", s.handleLeaderboard)
	mux.HandleFunc("POST /api/games/{gameId}/score", s.handleSubmitScore)
	mux.HandleFunc("GET /ws", s.handleWS)
	s.registerAdminRoutes(mux)
	mux.Handle("/", s.spaHandler())
	return withCommonHeaders(mux)
}

func (s *Server) handleInfo(w http.ResponseWriter, _ *http.Request) {
	s.cfgMu.RLock()
	cfgCopy := s.cfg
	s.cfgMu.RUnlock()
	adminReady, _ := s.store.IsAdminInitialized()
	writeJSON(w, http.StatusOK, map[string]any{
		"title":            cfgCopy.Title,
		"version":          config.Version,
		"port":             cfgCopy.Port,
		"dataDir":          s.store.DataDir(),
		"lanAddresses":     netinfo.DetectLANAddresses(cfgCopy.Port),
		"onlineCount":      s.hub.OnlineCount(),
		"games":            s.registry.ListMeta(),
		"paused":           cfgCopy.Paused,
		"pauseMessage":     cfgCopy.PauseMessage,
		"announcement":     cfgCopy.Announcement,
		"adminInitialized": adminReady,
	})
}

func (s *Server) handleGames(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"games": s.registry.ListMeta(),
	})
}

func (s *Server) handleLobby(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.rooms.LobbySnapshot())
}

func (s *Server) handlePlayerSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID       string `json:"id"`
		Token    string `json:"token"`
		Nickname string `json:"nickname"`
		Seat     string `json:"seat"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "请求参数解析失败")
		return
	}
	p, err := s.store.UpsertPlayer(req.ID, req.Token, req.Nickname, req.Seat)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"player": p,
	})
}

func (s *Server) handleLeaderboard(w http.ResponseWriter, r *http.Request) {
	gameID := r.PathValue("gameId")
	mod, ok := s.registry.GetAny(gameID)
	if !ok {
		writeError(w, http.StatusNotFound, "未找到该游戏")
		return
	}
	limit := 20
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}
	meta := mod.Meta()
	entries, err := s.store.Leaderboard(gameID, string(meta.ScoreMode), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "查询排行榜失败")
		return
	}
	if entries == nil {
		entries = []store.LeaderboardEntry{}
	}
	var recent []store.MatchRecord
	if meta.Kind == platform.KindMultiplayer {
		recent, _ = s.store.RecentMatches(gameID, 12)
	}
	if recent == nil {
		recent = []store.MatchRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"game":          meta,
		"entries":       entries,
		"recentMatches": recent,
	})
}

func (s *Server) handleSubmitScore(w http.ResponseWriter, r *http.Request) {
	if paused, msg := s.rooms.IsPaused(); paused {
		writeError(w, http.StatusForbidden, msg)
		return
	}
	gameID := r.PathValue("gameId")
	mod, ok := s.registry.Get(gameID)
	if !ok {
		writeError(w, http.StatusNotFound, "未找到该游戏")
		return
	}
	meta := mod.Meta()
	if meta.Kind != platform.KindSolo {
		writeError(w, http.StatusBadRequest, "联机游戏成绩由服务端自动结算")
		return
	}

	pid := strings.TrimSpace(r.Header.Get("X-Player-Id"))
	token := strings.TrimSpace(r.Header.Get("X-Player-Token"))
	player, err := s.store.GetPlayerByAuth(pid, token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "请先设置玩家昵称")
		return
	}

	var req struct {
		Score float64        `json:"score"`
		Meta  map[string]any `json:"meta"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "成绩数据格式错误")
		return
	}
	cleanScore, cleanMeta, err := mod.ValidateSoloScore(req.Score, req.Meta)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.RecordScore(gameID, player, cleanScore, cleanMeta); err != nil {
		writeError(w, http.StatusInternalServerError, "保存成绩失败")
		return
	}
	entries, _ := s.store.Leaderboard(gameID, string(meta.ScoreMode), 20)
	if entries == nil {
		entries = []store.LeaderboardEntry{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"savedScore": cleanScore,
		"entries":    entries,
	})
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	pid := strings.TrimSpace(r.URL.Query().Get("playerId"))
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	player, err := s.store.GetPlayerByAuth(pid, token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "无效的玩家会话，请刷新页面")
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("ws upgrade failed: %v", err)
		return
	}
	s.hub.ServeConn(conn, player)
}

func (s *Server) spaHandler() http.Handler {
	fileServer := http.FileServer(http.FS(s.staticFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cleanPath := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if cleanPath == "" {
			cleanPath = "index.html"
		}
		if f, err := s.staticFS.Open(cleanPath); err == nil {
			stat, _ := f.Stat()
			_ = f.Close()
			if stat != nil && !stat.IsDir() {
				if strings.HasPrefix(cleanPath, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				} else {
					w.Header().Set("Cache-Control", "no-cache")
				}
				fileServer.ServeHTTP(w, r)
				return
			}
		}

		// SPA fallback to index.html for client-side routes.
		if idx, err := fs.ReadFile(s.staticFS, "index.html"); err == nil {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(idx)
			return
		}
		http.NotFound(w, r)
	})
}

func withCommonHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
