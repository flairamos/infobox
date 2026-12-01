// Package card builds, signs and parses the portable profile card exchanged
// over NFC, QR codes and links.
package card

import (
	"bytes"
	"compress/gzip"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"

	"infobox/internal/model"
)

// Protocol version. Bump when the payload shape changes incompatibly.
const Version = 1

// Payload is deliberately compact: an NFC exchange should stay well under
// 4 KB, and a QR code starts to get unreliable above ~2 KB.
type Payload struct {
	V         int              `json:"v"`
	Name      string           `json:"n"`
	Bio       string           `json:"b,omitempty"`
	Avatar    string           `json:"a,omitempty"`
	WeChatID  string           `json:"w,omitempty"`
	Tags      []model.TagScore `json:"t,omitempty"`
	Accounts  []model.Account  `json:"ac"`
	IssuedAt  int64            `json:"ts"`
	PublicKey string           `json:"pk"`
	Sig       string           `json:"sig,omitempty"`
}

// FromProfile creates a signed payload from the local profile.
func FromProfile(p model.Profile, device model.Device) (Payload, error) {
	payload := Payload{
		V:         Version,
		Name:      strings.TrimSpace(p.Name),
		Bio:       strings.TrimSpace(p.Bio),
		WeChatID:  strings.TrimSpace(p.WeChatID),
		Tags:      clampTags(p.Tags),
		Accounts:  sanitizeAccounts(p.Accounts),
		IssuedAt:  time.Now().Unix(),
		PublicKey: device.PublicKey,
	}
	// A data: URL can be hundreds of KB; never put it on the wire.
	if strings.HasPrefix(p.Avatar, "http://") || strings.HasPrefix(p.Avatar, "https://") {
		payload.Avatar = p.Avatar
	}
	if payload.Name == "" {
		payload.Name = "未命名"
	}
	if err := Sign(&payload, device.PrivateKey); err != nil {
		return payload, err
	}
	return payload, nil
}

// Sign attaches an Ed25519 signature over the payload without the sig field.
func Sign(p *Payload, privateKeyB64 string) error {
	priv, err := decodeKey(privateKeyB64)
	if err != nil {
		return err
	}
	p.Sig = ""
	msg, err := json.Marshal(p)
	if err != nil {
		return err
	}
	p.Sig = base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, msg))
	return nil
}

// Verify reports whether the payload carries a valid signature. Unsigned
// payloads are accepted for imports but are shown as "未验证".
func Verify(p Payload) bool {
	if p.Sig == "" || p.PublicKey == "" {
		return false
	}
	pubRaw, err := base64.RawURLEncoding.DecodeString(p.PublicKey)
	if err != nil || len(pubRaw) != ed25519.PublicKeySize {
		return false
	}
	sig, err := base64.RawURLEncoding.DecodeString(p.Sig)
	if err != nil || len(sig) != ed25519.SignatureSize {
		return false
	}
	p.Sig = ""
	msg, err := json.Marshal(p)
	if err != nil {
		return false
	}
	return ed25519.Verify(ed25519.PublicKey(pubRaw), msg, sig)
}

// Marshal returns the wire JSON (unsigned fields included).
func Marshal(p Payload) ([]byte, error) { return json.Marshal(p) }

// Encode returns base64url JSON, suitable for a URL fragment or NFC.
func Encode(p Payload) (string, error) {
	b, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Decode accepts raw JSON, base64url JSON, or a URL carrying `#d=` / `?d=`.
func Decode(input string) (Payload, bool, error) {
	raw := strings.TrimSpace(input)
	if raw == "" {
		return Payload{}, false, errors.New("empty card")
	}

	if i := strings.Index(raw, "#d="); i >= 0 {
		raw = raw[i+3:]
	} else if i := strings.Index(raw, "?d="); i >= 0 {
		raw = raw[i+3:]
	}
	if u, err := url.Parse(raw); err == nil && u.Scheme != "" {
		if d := u.Fragment; strings.HasPrefix(d, "d=") {
			raw = strings.TrimPrefix(d, "d=")
		} else if d := u.Query().Get("d"); d != "" {
			raw = d
		}
	}
	if strings.HasPrefix(raw, "{") {
		var p Payload
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			return Payload{}, false, err
		}
		return p, Verify(p), nil
	}

	compressed := strings.HasPrefix(raw, "z")
	if compressed {
		raw = raw[1:]
	}
	if pad := len(raw) % 4; pad != 0 {
		raw += strings.Repeat("=", 4-pad)
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		// Tolerate standard base64 as well.
		b, err = base64.URLEncoding.DecodeString(raw)
		if err != nil {
			return Payload{}, false, fmt.Errorf("card is neither JSON nor base64: %w", err)
		}
	}
	if compressed {
		zr, err := gzip.NewReader(bytes.NewReader(b))
		if err != nil {
			return Payload{}, false, err
		}
		b, err = io.ReadAll(io.LimitReader(zr, 1<<20))
		_ = zr.Close()
		if err != nil {
			return Payload{}, false, err
		}
	}
	var p Payload
	if err := json.Unmarshal(b, &p); err != nil {
		return Payload{}, false, err
	}
	return p, Verify(p), nil
}

// ShareURL puts a card in a URL fragment so static hosting can render it
// without a backend. The fragment is never sent to the server.
func ShareURL(base string, p Payload) (string, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write(raw); err != nil {
		return "", err
	}
	if err := zw.Close(); err != nil {
		return "", err
	}
	enc := "z" + base64.RawURLEncoding.EncodeToString(buf.Bytes())

	base = strings.TrimSpace(base)
	if base == "" {
		base = "https://infobox.app/c"
	}
	base = strings.TrimRight(base, "/")
	return base + "#d=" + enc, nil
}

// ToEncounter converts a payload into the local contact record.
func ToEncounter(p Payload, method string, verified bool) model.Encounter {
	return model.Encounter{
		ID:       fmt.Sprintf("e_%d", time.Now().UnixNano()),
		Name:     p.Name,
		Bio:      p.Bio,
		Avatar:   p.Avatar,
		Tags:     clampTags(p.Tags),
		Accounts: sanitizeAccounts(p.Accounts),
		At:       time.Now().Unix(),
		Method:   method,
		Verified: verified,
	}
}

func decodeKey(s string) (ed25519.PrivateKey, error) {
	b, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(s))
	if err != nil {
		return nil, err
	}
	if len(b) != ed25519.PrivateKeySize {
		return nil, errors.New("invalid private key")
	}
	return ed25519.PrivateKey(b), nil
}

func clampTags(in []model.TagScore) []model.TagScore {
	out := make([]model.TagScore, 0, len(in))
	for _, t := range in {
		name := strings.TrimSpace(t.Name)
		if name == "" {
			continue
		}
		v := t.Value
		if v < 0 {
			v = 0
		}
		if v > 100 {
			v = 100
		}
		out = append(out, model.TagScore{Name: name, Value: v})
	}
	return out
}

func sanitizeAccounts(in []model.Account) []model.Account {
	out := make([]model.Account, 0, len(in))
	seen := make(map[string]bool, len(in))
	for _, a := range in {
		a.Platform = strings.TrimSpace(a.Platform)
		a.ID = strings.TrimSpace(a.ID)
		a.Label = strings.TrimSpace(a.Label)
		if a.Platform == "" || a.ID == "" || seen[a.Platform] {
			continue
		}
		seen[a.Platform] = true
		out = append(out, a)
	}
	return out
}
