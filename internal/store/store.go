// Package store persists the local state as a single JSON document.
//
// A JSON file is deliberate for the first release: it avoids cgo/SQLite on
// Android, is trivial to back up, and the data volume is tiny. Swap in SQLite
// when encounters or sync metadata outgrow it.
package store

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"infobox/internal/model"
)

// Store is safe for concurrent use.
type Store struct {
	mu    sync.RWMutex
	path  string
	state model.State
}

// Open loads (or creates) the state file.
func Open() (*Store, error) {
	dir, err := dataDir()
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "state.json")}

	b, err := os.ReadFile(s.path)
	switch {
	case err == nil:
		if err := json.Unmarshal(b, &s.state); err != nil {
			// Never silently destroy a corrupt file: move it aside.
			_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().Format("20060102-150405"))
			s.state = model.State{}
		}
	case errors.Is(err, os.ErrNotExist):
		s.state = model.State{}
	default:
		return nil, err
	}

	if err := s.ensure(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) ensure() error {
	changed := false
	if s.state.Device.PrivateKey == "" || s.state.Device.PublicKey == "" {
		dev, err := newDevice()
		if err != nil {
			return err
		}
		s.state.Device = dev
		changed = true
	}
	if s.state.Profile.ID == "" {
		s.state.Profile.ID = "u_" + randomHex(8)
		changed = true
	}
	if s.state.Profile.Name == "" {
		s.state.Profile.Name = "我的名片"
		changed = true
	}
	if len(s.state.Profile.Tags) == 0 {
		s.state.Profile.Tags = defaultTags()
		changed = true
	}
	if s.state.Profile.Accounts == nil {
		s.state.Profile.Accounts = []model.Account{}
		changed = true
	}
	if s.state.Encounters == nil {
		s.state.Encounters = []model.Encounter{}
		changed = true
	}
	if strings.TrimSpace(s.state.BaseURL) == "" {
		s.state.BaseURL = "https://infobox.app/c"
		changed = true
	}
	if changed {
		return s.saveLocked()
	}
	return nil
}

// Snapshot returns a defensive copy.
func (s *Store) Snapshot() model.State {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return clone(s.state)
}

// UpdateProfile applies fn to the profile and persists the result.
func (s *Store) UpdateProfile(fn func(*model.Profile) error) (model.Profile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := fn(&s.state.Profile); err != nil {
		return model.Profile{}, err
	}
	s.state.Profile.UpdatedAt = time.Now().Unix()
	if err := s.saveLocked(); err != nil {
		return model.Profile{}, err
	}
	return s.state.Profile, nil
}

// AddEncounter prepends an encounter and persists it.
func (s *Store) AddEncounter(e model.Encounter) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Encounters = append([]model.Encounter{e}, s.state.Encounters...)
	if len(s.state.Encounters) > 500 {
		s.state.Encounters = s.state.Encounters[:500]
	}
	return s.saveLocked()
}

// DeleteEncounter removes one encounter by ID.
func (s *Store) DeleteEncounter(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.state.Encounters[:0]
	for _, e := range s.state.Encounters {
		if e.ID != id {
			out = append(out, e)
		}
	}
	s.state.Encounters = out
	return s.saveLocked()
}

// ClearEncounters removes all encounters.
func (s *Store) ClearEncounters() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Encounters = []model.Encounter{}
	return s.saveLocked()
}

// SetBaseURL sets the public H5 card host.
func (s *Store) SetBaseURL(u string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.BaseURL = strings.TrimSpace(u)
	return s.saveLocked()
}

// SetWeChatQR stores the user's WeChat QR image as a data URL.
func (s *Store) SetWeChatQR(dataURL string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Profile.WeChatQR = dataURL
	s.state.Profile.UpdatedAt = time.Now().Unix()
	return s.saveLocked()
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.path); err == nil {
		return nil
	}
	// Windows cannot rename over an existing file; only delete if the first
	// attempt failed, so a transient error cannot destroy the only copy.
	_ = os.Remove(s.path)
	return os.Rename(tmp, s.path)
}

func dataDir() (string, error) {
	if p := application.Mobile.StoragePath(); p != "" {
		return filepath.Join(p, "infobox"), nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "infobox"), nil
}

func newDevice() (model.Device, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return model.Device{}, err
	}
	return model.Device{
		ID:         "d_" + randomHex(8),
		PublicKey:  base64.RawURLEncoding.EncodeToString(pub),
		PrivateKey: base64.RawURLEncoding.EncodeToString(priv),
	}, nil
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func defaultTags() []model.TagScore {
	return []model.TagScore{
		{Name: "科技", Value: 72},
		{Name: "音乐", Value: 45},
		{Name: "旅行", Value: 64},
		{Name: "运动", Value: 38},
		{Name: "美食", Value: 56},
		{Name: "职场", Value: 68},
	}
}

func clone(in model.State) model.State {
	b, _ := json.Marshal(in)
	var out model.State
	_ = json.Unmarshal(b, &out)
	if out.Encounters == nil {
		out.Encounters = []model.Encounter{}
	}
	if out.Profile.Accounts == nil {
		out.Profile.Accounts = []model.Account{}
	}
	return out
}
