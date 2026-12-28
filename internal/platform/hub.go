package platform

import (
	"encoding/json"
	"log"
	"sync"
	"time"

	"classplay/internal/store"

	"github.com/gorilla/websocket"
)

const (
	wsWriteWait  = 10 * time.Second
	wsPongWait   = 45 * time.Second
	wsPingPeriod = 20 * time.Second
	wsMaxMsgSize = 64 * 1024
)

// Client represents one active WebSocket connection for a student.
type Client struct {
	hub      *Hub
	conn     *websocket.Conn
	player   store.Player
	send     chan []byte
	closeMu  sync.Mutex
	closed   bool
	lobbySub string // "" = none, "*" = all, or specific gameId
}

// Hub tracks all online WebSocket clients and delivers non-blocking JSON frames.
type Hub struct {
	mu      sync.RWMutex
	clients map[string]*Client // playerID -> active Client
	handler func(player store.Player, env WSEnvelope)
	onConn  func(player store.Player)
	onDisc  func(player store.Player)
}

func NewHub() *Hub {
	return &Hub{
		clients: make(map[string]*Client),
	}
}

func (h *Hub) SetCallbacks(
	onConn func(store.Player),
	onDisc func(store.Player),
	handler func(store.Player, WSEnvelope),
) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.onConn = onConn
	h.onDisc = onDisc
	h.handler = handler
}

func (h *Hub) OnlineCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

func (h *Hub) IsOnline(playerID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	_, ok := h.clients[playerID]
	return ok
}

// ServeConn registers a new WebSocket connection for the authenticated player and starts read/write pumps.
func (h *Hub) ServeConn(conn *websocket.Conn, player store.Player) {
	client := &Client{
		hub:    h,
		conn:   conn,
		player: player,
		send:   make(chan []byte, 64),
	}

	h.mu.Lock()
	old := h.clients[player.ID]
	h.clients[player.ID] = client
	onConn := h.onConn
	h.mu.Unlock()

	if old != nil {
		old.closeSafe()
	}

	go client.writePump()
	if onConn != nil {
		onConn(player)
	}
	client.readPump()
}

func (h *Hub) unregister(c *Client) {
	h.mu.Lock()
	var onDisc func(store.Player)
	if cur, ok := h.clients[c.player.ID]; ok && cur == c {
		delete(h.clients, c.player.ID)
		onDisc = h.onDisc
	}
	h.mu.Unlock()

	c.closeSafe()
	if onDisc != nil {
		onDisc(c.player)
	}
}

func (h *Hub) SetLobbySubscription(playerID, gameID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c, ok := h.clients[playerID]; ok {
		c.lobbySub = gameID
	}
}

// Send encodes and pushes an envelope to one player without blocking.
func (h *Hub) Send(playerID, msgType string, payload any) {
	data, err := marshalEnvelope(msgType, payload)
	if err != nil {
		return
	}
	h.mu.RLock()
	c := h.clients[playerID]
	h.mu.RUnlock()
	if c != nil {
		c.enqueue(data)
	}
}

// BroadcastLobby sends a lobby snapshot to all connected clients (or filtered subscribers).
func (h *Hub) BroadcastLobby(msgType string, payload any) {
	data, err := marshalEnvelope(msgType, payload)
	if err != nil {
		return
	}
	h.mu.RLock()
	targets := make([]*Client, 0, len(h.clients))
	for _, c := range h.clients {
		targets = append(targets, c)
	}
	h.mu.RUnlock()
	for _, c := range targets {
		c.enqueue(data)
	}
}

func marshalEnvelope(msgType string, payload any) ([]byte, error) {
	var raw json.RawMessage
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		raw = b
	}
	return json.Marshal(WSEnvelope{
		Type:    msgType,
		Payload: raw,
	})
}

func (c *Client) enqueue(data []byte) {
	c.closeMu.Lock()
	defer c.closeMu.Unlock()
	if c.closed {
		return
	}
	select {
	case c.send <- data:
	default:
		// Slow client: drop connection cleanly so it never stalls the server.
		c.closed = true
		close(c.send)
		_ = c.conn.Close()
	}
}

func (c *Client) closeSafe() {
	c.closeMu.Lock()
	defer c.closeMu.Unlock()
	if c.closed {
		return
	}
	c.closed = true
	close(c.send)
	_ = c.conn.Close()
}

func (c *Client) readPump() {
	defer c.hub.unregister(c)

	c.conn.SetReadLimit(wsMaxMsgSize)
	_ = c.conn.SetReadDeadline(time.Now().Add(wsPongWait))
	c.conn.SetPongHandler(func(string) error {
		_ = c.conn.SetReadDeadline(time.Now().Add(wsPongWait))
		return nil
	})

	for {
		_, msg, err := c.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseNormalClosure, websocket.CloseNoStatusReceived) {
				log.Printf("ws read error (%s): %v", c.player.Nickname, err)
			}
			return
		}
		var env WSEnvelope
		if err := json.Unmarshal(msg, &env); err != nil {
			c.hub.Send(c.player.ID, "error", map[string]string{"message": "无效的消息格式"})
			continue
		}
		if env.Type == "ping" {
			c.hub.Send(c.player.ID, "pong", nil)
			continue
		}
		c.hub.mu.RLock()
		handler := c.hub.handler
		c.hub.mu.RUnlock()
		if handler != nil {
			handler(c.player, env)
		}
	}
}

func (c *Client) writePump() {
	ticker := time.NewTicker(wsPingPeriod)
	defer func() {
		ticker.Stop()
		c.closeSafe()
	}()

	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
