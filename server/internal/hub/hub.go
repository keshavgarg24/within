// Package hub tracks live WebSocket connections per user and delivers frames to them.
package hub

import (
	"sync"
	"sync/atomic"

	"github.com/google/uuid"
)

// Client is one live connection.
type Client struct {
	UserID uuid.UUID
	SID    uuid.UUID
	Send   chan []byte
	fg     atomic.Bool
	kick   func()
}

// NewClient makes a connection record. sid is the session that opened it, so revoking that session can close it.
func NewClient(user, sid uuid.UUID, kick func()) *Client {
	return &Client{UserID: user, SID: sid, Send: make(chan []byte, 128), kick: kick}
}

func (c *Client) IsForeground() bool { return c.fg.Load() }

// SetForeground records whether the app UI is currently visible on this connection.
func (c *Client) SetForeground(v bool) { c.fg.Store(v) }

type Hub struct {
	mu     sync.RWMutex
	byUser map[uuid.UUID]map[*Client]struct{}
}

func New() *Hub { return &Hub{byUser: map[uuid.UUID]map[*Client]struct{}{}} }

// Add registers c and reports whether it is the user's first connection.
func (h *Hub) Add(c *Client) (first bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	m := h.byUser[c.UserID]
	if m == nil {
		m = map[*Client]struct{}{}
		h.byUser[c.UserID] = m
	}
	m[c] = struct{}{}
	return len(m) == 1
}

// Remove unregisters c and reports whether the user has no connections left.
func (h *Hub) Remove(c *Client) (last bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	m := h.byUser[c.UserID]
	delete(m, c)
	if len(m) == 0 {
		delete(h.byUser, c.UserID)
		return true
	}
	return false
}

// Online reports whether the user has any connection.
func (h *Hub) Online(u uuid.UUID) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.byUser[u]) > 0
}

// Foreground reports whether any of the user's connections has the app visible.
func (h *Hub) Foreground(u uuid.UUID) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.byUser[u] {
		if c.fg.Load() {
			return true
		}
	}
	return false
}

// Send delivers a frame to all of a user's connections. A client whose buffer is full is
// disconnected rather than allowed to stall the sender.
func (h *Hub) Send(u uuid.UUID, frame []byte) {
	h.mu.RLock()
	conns := make([]*Client, 0, len(h.byUser[u]))
	for c := range h.byUser[u] {
		conns = append(conns, c)
	}
	h.mu.RUnlock()
	for _, c := range conns {
		select {
		case c.Send <- frame:
		default:
			if c.kick != nil {
				c.kick()
			}
		}
	}
}

// Connections returns how many sockets are open on this instance.
func (h *Hub) Connections() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	n := 0
	for _, set := range h.byUser {
		n += len(set)
	}
	return n
}

// KickUser closes every connection of a person (suspension, deletion request, password reset).
func (h *Hub) KickUser(u uuid.UUID) {
	h.mu.RLock()
	var cs []*Client
	for c := range h.byUser[u] {
		cs = append(cs, c)
	}
	h.mu.RUnlock()
	for _, c := range cs {
		c.kick()
	}
}

// KickSession closes the connections opened by one session (sign-out or revoking a device).
func (h *Hub) KickSession(sid uuid.UUID) {
	h.mu.RLock()
	var cs []*Client
	for _, set := range h.byUser {
		for c := range set {
			if c.SID == sid {
				cs = append(cs, c)
			}
		}
	}
	h.mu.RUnlock()
	for _, c := range cs {
		c.kick()
	}
}
