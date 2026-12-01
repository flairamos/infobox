// Package model contains the shared data types for InfoBox.
package model

// Account is one social platform identity owned by a person.
//
// ID is the value the target app's deep link expects, not necessarily the
// human-readable account name. For example, Douyin needs a numeric uid or a
// sec_uid, Weibo needs a numeric uid, and X needs a handle.
type Account struct {
	Platform string `json:"platform"`
	ID       string `json:"id"`
	Label    string `json:"label,omitempty"`
	Verified bool   `json:"verified"`
}

// TagScore is one axis of the social radar. Values are 0-100.
type TagScore struct {
	Name  string `json:"name"`
	Value int    `json:"value"`
}

// Profile is the local user's card.
type Profile struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	Bio       string     `json:"bio"`
	Avatar    string     `json:"avatar"`
	WeChatID  string     `json:"wechatId"`
	WeChatQR  string     `json:"wechatQr"`
	Tags      []TagScore `json:"tags"`
	Accounts  []Account  `json:"accounts"`
	UpdatedAt int64      `json:"updatedAt"`
}

// Encounter is a card received from another person.
type Encounter struct {
	ID       string     `json:"id"`
	Name     string     `json:"name"`
	Bio      string     `json:"bio"`
	Avatar   string     `json:"avatar"`
	Tags     []TagScore `json:"tags"`
	Accounts []Account  `json:"accounts"`
	At       int64      `json:"at"`
	Method   string     `json:"method"` // nfc | qr | link | demo
	Verified bool       `json:"verified"`
}

// Device holds the Ed25519 identity used to sign outgoing cards.
type Device struct {
	ID         string `json:"id"`
	PublicKey  string `json:"publicKey"`
	PrivateKey string `json:"privateKey"`
}

// State is the whole persisted document.
type State struct {
	Profile    Profile     `json:"profile"`
	Encounters []Encounter `json:"encounters"`
	Device     Device      `json:"device"`
	BaseURL    string      `json:"baseUrl"`
}
