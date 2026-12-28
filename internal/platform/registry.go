package platform

import (
	"fmt"
	"sort"
	"sync"
)

// AdminGameInfo describes a registered game together with its current enabled toggle.
type AdminGameInfo struct {
	Meta    GameMeta `json:"meta"`
	Enabled bool     `json:"enabled"`
}

// Registry manages all registered mini-game modules and runtime enable/disable state.
type Registry struct {
	mu       sync.RWMutex
	order    []string
	modules  map[string]GameModule
	disabled map[string]bool
}

func NewRegistry(disabledIDs []string) *Registry {
	disabled := make(map[string]bool, len(disabledIDs))
	for _, id := range disabledIDs {
		disabled[id] = true
	}
	return &Registry{
		modules:  make(map[string]GameModule),
		disabled: disabled,
	}
}

func (r *Registry) Register(mod GameModule) error {
	meta := mod.Meta()
	if meta.ID == "" {
		return fmt.Errorf("game module id cannot be empty")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.modules[meta.ID]; exists {
		return fmt.Errorf("duplicate game module id: %s", meta.ID)
	}
	r.order = append(r.order, meta.ID)
	r.modules[meta.ID] = mod
	return nil
}

// Get returns a game module only when it is currently enabled for students.
func (r *Registry) Get(id string) (GameModule, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if r.disabled[id] {
		return nil, false
	}
	m, ok := r.modules[id]
	return m, ok
}

// GetAny returns a registered module regardless of enabled state (for admin leaderboard management).
func (r *Registry) GetAny(id string) (GameModule, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	m, ok := r.modules[id]
	return m, ok
}

// ListMeta returns metadata of all currently enabled games for student menus.
func (r *Registry) ListMeta() []GameMeta {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]GameMeta, 0, len(r.order))
	for _, id := range r.order {
		if r.disabled[id] {
			continue
		}
		out = append(out, r.modules[id].Meta())
	}
	return out
}

// ListAllAdmin returns every registered game with its enabled status for the teacher console.
func (r *Registry) ListAllAdmin() []AdminGameInfo {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]AdminGameInfo, 0, len(r.order))
	for _, id := range r.order {
		out = append(out, AdminGameInfo{
			Meta:    r.modules[id].Meta(),
			Enabled: !r.disabled[id],
		})
	}
	return out
}

// SetEnabled toggles whether students can access a specific game.
func (r *Registry) SetEnabled(id string, enabled bool) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.modules[id]; !ok {
		return false
	}
	if enabled {
		delete(r.disabled, id)
	} else {
		r.disabled[id] = true
	}
	return true
}

// DisabledIDs returns a sorted snapshot of disabled game IDs for saving to config.json.
func (r *Registry) DisabledIDs() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	ids := make([]string, 0, len(r.disabled))
	for id := range r.disabled {
		if _, exists := r.modules[id]; exists {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return ids
}
