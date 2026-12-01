// Package service exposes the InfoBox domain to the Wails frontend.
package service

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"infobox/internal/card"
	"infobox/internal/model"
	"infobox/internal/platform"
	"infobox/internal/store"
)

// SocialService is bound to JavaScript by Wails.
type SocialService struct {
	store *store.Store
	app   *application.App
}

// StateView is the single payload the UI loads on startup.
type StateView struct {
	Profile    model.Profile     `json:"profile"`
	Encounters []model.Encounter `json:"encounters"`
	Platforms  []platform.Info   `json:"platforms"`
	DeviceID   string            `json:"deviceId"`
	PublicKey  string            `json:"publicKey"`
	BaseURL    string            `json:"baseUrl"`
	IsMobile   bool              `json:"isMobile"`
}

// LinkView tells the UI what a platform button should do.
type LinkView struct {
	Platform string `json:"platform"`
	Name     string `json:"name"`
	Deep     string `json:"deep"`
	Web      string `json:"web"`
	ID       string `json:"id"`
}

// NewSocialService opens the local store.
func NewSocialService() (*SocialService, error) {
	st, err := store.Open()
	if err != nil {
		return nil, err
	}
	return &SocialService{store: st}, nil
}

// Attach gives the service access to the running app (browser + events).
func (s *SocialService) Attach(app *application.App) { s.app = app }

// GetState returns everything the UI needs for a first paint.
func (s *SocialService) GetState() (StateView, error) {
	st := s.store.Snapshot()
	return StateView{
		Profile:    st.Profile,
		Encounters: st.Encounters,
		Platforms:  platform.Platforms,
		DeviceID:   st.Device.ID,
		PublicKey:  st.Device.PublicKey,
		BaseURL:    st.BaseURL,
		IsMobile:   application.System.IsMobile(),
	}, nil
}

// SaveProfile validates and persists the editable profile fields.
func (s *SocialService) SaveProfile(p model.Profile) (model.Profile, error) {
	p.Name = strings.TrimSpace(p.Name)
	p.Bio = strings.TrimSpace(p.Bio)
	p.WeChatID = strings.TrimSpace(p.WeChatID)
	if p.Name == "" {
		return model.Profile{}, errors.New("昵称不能为空")
	}
	if len([]rune(p.Name)) > 40 {
		return model.Profile{}, errors.New("昵称最多 40 个字")
	}
	if len([]rune(p.Bio)) > 200 {
		return model.Profile{}, errors.New("简介最多 200 个字")
	}
	if len(p.Tags) > 8 {
		p.Tags = p.Tags[:8]
	}
	seen := make(map[string]bool, len(p.Accounts))
	accounts := make([]model.Account, 0, len(p.Accounts))
	for _, a := range p.Accounts {
		a.Platform = strings.TrimSpace(a.Platform)
		a.ID = strings.TrimSpace(a.ID)
		if a.Platform == "" || a.ID == "" || seen[a.Platform] {
			continue
		}
		if _, ok := platform.Get(a.Platform); !ok {
			continue
		}
		seen[a.Platform] = true
		accounts = append(accounts, a)
	}
	p.Accounts = accounts
	for i := range p.Tags {
		if p.Tags[i].Value < 0 {
			p.Tags[i].Value = 0
		}
		if p.Tags[i].Value > 100 {
			p.Tags[i].Value = 100
		}
	}
	// Reject oversized inline avatars; 1.5 MB is already generous for a card.
	if strings.HasPrefix(p.Avatar, "data:") && len(p.Avatar) > 1_500_000 {
		return model.Profile{}, errors.New("头像图片太大，请换一张小于 1.5MB 的图片")
	}

	updated, err := s.store.UpdateProfile(func(cur *model.Profile) error {
		// Preserve secrets the editor does not round-trip.
		if p.WeChatQR == "" {
			p.WeChatQR = cur.WeChatQR
		}
		if p.ID == "" {
			p.ID = cur.ID
		}
		if p.Avatar == "" {
			p.Avatar = cur.Avatar
		}
		p.UpdatedAt = time.Now().Unix()
		*cur = p
		return nil
	})
	if err != nil {
		return model.Profile{}, err
	}
	return updated, nil
}

// ImportAccount parses a share link (or raw ID) into an account. It does not
// persist: the editor keeps the draft and SaveProfile commits the whole card,
// so closing the sheet without saving does not leak a half-finished binding.
func (s *SocialService) ImportAccount(platformKey, link string) (model.Account, error) {
	res, err := platform.Resolve(context.Background(), platformKey, link)
	if err != nil {
		return model.Account{}, err
	}
	acc := model.Account{Platform: res.Platform, ID: res.ID, Label: res.Label}
	if acc.Label == "" {
		acc.Label = res.ID
	}
	return acc, nil
}

// RemoveAccount deletes one platform binding.
func (s *SocialService) RemoveAccount(platformKey string) (model.Profile, error) {
	return s.store.UpdateProfile(func(p *model.Profile) error {
		out := p.Accounts[:0]
		for _, a := range p.Accounts {
			if a.Platform != platformKey {
				out = append(out, a)
			}
		}
		p.Accounts = out
		return nil
	})
}

// AccountLink returns the deep link and web fallback for one bound account.
func (s *SocialService) AccountLink(platformKey string) (LinkView, error) {
	st := s.store.Snapshot()
	for _, a := range st.Profile.Accounts {
		if a.Platform == platformKey {
			return s.LinkFor(platformKey, a.ID)
		}
	}
	return LinkView{}, fmt.Errorf("还没有绑定 %s", platformKey)
}

// LinkFor builds both links for an arbitrary account (used for received cards).
func (s *SocialService) LinkFor(platformKey, id string) (LinkView, error) {
	info, ok := platform.Get(platformKey)
	if !ok {
		return LinkView{}, fmt.Errorf("不支持的平台 %q", platformKey)
	}
	deep, web, err := platform.Build(platformKey, id)
	if err != nil {
		return LinkView{}, err
	}
	return LinkView{Platform: platformKey, Name: info.Name, Deep: deep, Web: web, ID: id}, nil
}

// OpenLink opens an arbitrary platform account. Android gets the app deep
// link; desktop opens the web fallback.
func (s *SocialService) OpenLink(platformKey, id string) (string, error) {
	link, err := s.LinkFor(platformKey, id)
	if err != nil {
		return "", err
	}
	if link.Deep == "" {
		return "", errors.New("微信不支持直接打开个人主页，请复制微信号")
	}
	if application.System.IsMobile() {
		application.Mobile.OpenURL(link.Deep)
		return link.Deep, nil
	}
	if s.app == nil {
		return "", errors.New("应用尚未初始化")
	}
	if err := s.app.Browser.OpenURL(link.Web); err != nil {
		return "", err
	}
	return link.Web, nil
}

// OpenWeChatScanner asks WeChat to open its scanner (方案 A for WeChat).
// The scheme is undocumented and may stop working; the UI also offers a
// manual "open WeChat" button.
func (s *SocialService) OpenWeChatScanner() error {
	if application.System.IsMobile() {
		application.Mobile.OpenURL("weixin://dl/scan")
		return nil
	}
	if s.app == nil {
		return errors.New("应用尚未初始化")
	}
	return s.app.Browser.OpenURL("https://weixin.qq.com/")
}

// OpenAccount opens the bound account. Android gets the app deep link; desktop
// opens the web fallback because custom schemes are not registered.
func (s *SocialService) OpenAccount(platformKey string) (string, error) {
	link, err := s.AccountLink(platformKey)
	if err != nil {
		return "", err
	}
	if link.Deep == "" {
		return "", errors.New("微信不支持直接打开个人主页，请使用二维码或复制微信号")
	}
	if application.System.IsMobile() {
		application.Mobile.OpenURL(link.Deep)
		return link.Deep, nil
	}
	if s.app == nil {
		return "", errors.New("应用尚未初始化")
	}
	if err := s.app.Browser.OpenURL(link.Web); err != nil {
		return "", err
	}
	return link.Web, nil
}

// OpenURL opens an arbitrary URL (used by the H5 preview and web fallbacks).
func (s *SocialService) OpenURL(u string) error {
	u = strings.TrimSpace(u)
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return errors.New("只支持 http/https 链接")
	}
	if application.System.IsMobile() {
		application.Mobile.OpenURL(u)
		return nil
	}
	if s.app == nil {
		return errors.New("应用尚未初始化")
	}
	return s.app.Browser.OpenURL(u)
}

// BuildNfcPayload returns the signed JSON that the Android HCE service serves.
func (s *SocialService) BuildNfcPayload() (string, error) {
	st := s.store.Snapshot()
	p, err := card.FromProfile(st.Profile, st.Device)
	if err != nil {
		return "", err
	}
	b, err := card.Marshal(p)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// BuildShareURL returns the H5 card URL (fragment carries the card).
func (s *SocialService) BuildShareURL() (string, error) {
	st := s.store.Snapshot()
	p, err := card.FromProfile(st.Profile, st.Device)
	if err != nil {
		return "", err
	}
	return card.ShareURL(st.BaseURL, p)
}

// BuildQRPayload returns a compact string for QR codes: the signed card JSON.
func (s *SocialService) BuildQRPayload() (string, error) {
	return s.BuildNfcPayload()
}

// IngestCard parses, verifies and stores a card received over NFC, QR or link.
func (s *SocialService) IngestCard(raw string, method string) (model.Encounter, error) {
	p, verified, err := card.Decode(raw)
	if err != nil {
		return model.Encounter{}, fmt.Errorf("名片解析失败: %w", err)
	}
	if p.Name == "" {
		return model.Encounter{}, errors.New("名片没有昵称")
	}
	if method == "" {
		method = "nfc"
	}
	enc := card.ToEncounter(p, method, verified)

	// The reader can fire more than once while phones stay together.
	existing := s.store.Snapshot().Encounters
	if len(existing) > 0 && existing[0].Name == enc.Name && time.Now().Unix()-existing[0].At < 30 && sameAccounts(existing[0], enc) {
		return existing[0], nil
	}

	if err := s.store.AddEncounter(enc); err != nil {
		return model.Encounter{}, err
	}
	if s.app != nil {
		s.app.Event.Emit("card:received", enc)
	}
	return enc, nil
}

// IngestDemo creates a believable card for desktop testing.
func (s *SocialService) IngestDemo() (model.Encounter, error) {
	demoProfile := model.Profile{
		ID:   "u_demo",
		Name: "林可",
		Bio:  "做产品，也做咖啡。周末在山上。",
		Tags: []model.TagScore{{Name: "科技", Value: 82}, {Name: "音乐", Value: 63}, {Name: "旅行", Value: 90}, {Name: "运动", Value: 48}, {Name: "美食", Value: 76}, {Name: "职场", Value: 55}},
		Accounts: []model.Account{
			{Platform: "wechat", ID: "linke_wx", Label: "linke_wx"},
			{Platform: "weibo", ID: "1234567890", Label: "uid:1234567890"},
			{Platform: "douyin", ID: "MS4wLjABAAAA_demo", Label: "抖音", Verified: true},
			{Platform: "x", ID: "linke", Label: "@linke"},
			{Platform: "kuaishou", ID: "3xdemo", Label: "3xdemo"},
		},
	}
	dev, err := demoDevice()
	if err != nil {
		return model.Encounter{}, err
	}
	p, err := card.FromProfile(demoProfile, dev)
	if err != nil {
		return model.Encounter{}, err
	}
	b, err := card.Marshal(p)
	if err != nil {
		return model.Encounter{}, err
	}
	return s.IngestCard(string(b), "demo")
}

// DeleteEncounter removes one contact.
func (s *SocialService) DeleteEncounter(id string) error { return s.store.DeleteEncounter(id) }

// ClearEncounters removes all contacts.
func (s *SocialService) ClearEncounters() error { return s.store.ClearEncounters() }

// SetBaseURL changes the public H5 host used for share links.
func (s *SocialService) SetBaseURL(u string) error {
	u = strings.TrimSpace(u)
	if u == "" {
		return errors.New("域名不能为空")
	}
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		return errors.New("请填写完整的 https:// 地址")
	}
	return s.store.SetBaseURL(u)
}

// SetWeChatQR stores the user's WeChat QR image as a data URL.
func (s *SocialService) SetWeChatQR(dataURL string) (model.Profile, error) {
	if !strings.HasPrefix(dataURL, "data:image/") {
		return model.Profile{}, errors.New("请上传图片文件")
	}
	if len(dataURL) > 2_000_000 {
		return model.Profile{}, errors.New("二维码图片太大，请换一张")
	}
	if err := s.store.SetWeChatQR(dataURL); err != nil {
		return model.Profile{}, err
	}
	return s.store.Snapshot().Profile, nil
}

// ShareText returns a human-readable invitation, used by the share sheet.
func (s *SocialService) ShareText() (string, error) {
	url, err := s.BuildShareURL()
	if err != nil {
		return "", err
	}
	st := s.store.Snapshot()
	return fmt.Sprintf("%s 的社交名片：%s", st.Profile.Name, url), nil
}

func sameAccounts(a model.Encounter, b model.Encounter) bool {
	if len(a.Accounts) != len(b.Accounts) {
		return false
	}
	ja, _ := json.Marshal(a.Accounts)
	jb, _ := json.Marshal(b.Accounts)
	return string(ja) == string(jb)
}

func demoDevice() (model.Device, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return model.Device{}, err
	}
	return model.Device{
		ID:         "d_demo",
		PublicKey:  base64.RawURLEncoding.EncodeToString(pub),
		PrivateKey: base64.RawURLEncoding.EncodeToString(priv),
	}, nil
}
