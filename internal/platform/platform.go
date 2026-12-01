// Package platform knows how to turn a social account ID into a deep link and
// how to pull that ID out of a profile share link.
//
// Everything here is best-effort: these schemes are not contractual APIs and
// change between app releases. The caller must always keep a web fallback.
package platform

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Info describes a supported platform for the frontend.
type Info struct {
	Key     string `json:"key"`
	Name    string `json:"name"`
	Short   string `json:"short"`
	Color   string `json:"color"`
	Kind    string `json:"kind"` // "deep" or "wechat"
	IDLabel string `json:"idLabel"`
	Hint    string `json:"hint"`
}

// Platforms is ordered the way the UI shows them.
var Platforms = []Info{
	{Key: "wechat", Name: "微信", Short: "微", Color: "#07C160", Kind: "wechat", IDLabel: "微信号", Hint: "微信不开放个人主页，只能展示二维码或复制微信号"},
	{Key: "weibo", Name: "微博", Short: "博", Color: "#E6162D", Kind: "deep", IDLabel: "数字 UID", Hint: "粘贴主页链接，例如 weibo.com/u/1234567890"},
	{Key: "douyin", Name: "抖音", Short: "抖", Color: "#FE2C55", Kind: "deep", IDLabel: "uid / sec_uid", Hint: "粘贴主页分享链接；抖音号本身不能直接打开主页"},
	{Key: "kuaishou", Name: "快手", Short: "快", Color: "#FF4906", Kind: "deep", IDLabel: "数字 uid", Hint: "粘贴主页分享链接，例如 kuaishou.com/profile/3x..."},
	{Key: "x", Name: "X", Short: "X", Color: "#0F1419", Kind: "deep", IDLabel: "@handle", Hint: "粘贴 x.com/yourname 或直接输入 @yourname"},
	{Key: "xiaohongshu", Name: "小红书", Short: "红", Color: "#FF2442", Kind: "deep", IDLabel: "user_id", Hint: "粘贴主页分享链接"},
	{Key: "bilibili", Name: "哔哩哔哩", Short: "B", Color: "#00A1D6", Kind: "deep", IDLabel: "数字 mid", Hint: "粘贴 space.bilibili.com/123456 链接"},
}

var byKey = func() map[string]Info {
	m := make(map[string]Info, len(Platforms))
	for _, p := range Platforms {
		m[p.Key] = p
	}
	return m
}()

// Get returns platform metadata.
func Get(key string) (Info, bool) {
	p, ok := byKey[key]
	return p, ok
}

// Build returns the deep link and the web fallback for an account.
// For WeChat both values are empty because no profile deep link exists.
func Build(key, id string) (deep, web string, err error) {
	p, ok := byKey[key]
	if !ok {
		return "", "", fmt.Errorf("unknown platform %q", key)
	}
	id = strings.TrimSpace(id)
	if id == "" {
		return "", "", errors.New("empty account id")
	}
	if p.Kind == "wechat" {
		return "", "", nil
	}
	switch key {
	case "weibo":
		deep = "sinaweibo://userinfo?uid=" + url.QueryEscape(id)
		web = "https://m.weibo.cn/u/" + url.PathEscape(id)
	case "douyin":
		deep = "snssdk1128://user/profile/" + url.PathEscape(id)
		web = "https://www.douyin.com/user/" + url.PathEscape(id)
	case "kuaishou":
		deep = "kwai://profile/" + url.PathEscape(id)
		web = "https://www.kuaishou.com/profile/" + url.PathEscape(id)
	case "x":
		handle := strings.TrimPrefix(id, "@")
		deep = "twitter://user?screen_name=" + url.QueryEscape(handle)
		web = "https://x.com/" + url.PathEscape(handle)
	case "xiaohongshu":
		deep = "xhsdiscover://user/" + url.PathEscape(id)
		web = "https://www.xiaohongshu.com/user/profile/" + url.PathEscape(id)
	case "bilibili":
		deep = "bilibili://space/" + url.PathEscape(id)
		web = "https://space.bilibili.com/" + url.PathEscape(id)
	default:
		return "", "", fmt.Errorf("no link builder for %q", key)
	}
	return deep, web, nil
}

// Search returns a deep link that opens the platform's in-app search results.
// It is the fallback when only a human-readable account name is known.
func Search(key, keyword string) string {
	keyword = strings.TrimSpace(keyword)
	if keyword == "" {
		return ""
	}
	switch key {
	case "weibo":
		return "sinaweibo://searchall?q=" + url.QueryEscape(keyword)
	case "douyin":
		return "snssdk1128://search?keyword=" + url.QueryEscape(keyword)
	case "kuaishou":
		return "kwai://search?keyword=" + url.QueryEscape(keyword)
	case "bilibili":
		return "bilibili://search/?keyword=" + url.QueryEscape(keyword)
	}
	return ""
}

// Result is the outcome of resolving a pasted share link or raw ID.
type Result struct {
	Platform string `json:"platform"`
	ID       string `json:"id"`
	Label    string `json:"label"`
	Note     string `json:"note"`
}

// Resolve turns a pasted link (or raw ID) into the ID a deep link needs.
// For short links it follows redirects once, using a mobile user agent.
func Resolve(ctx context.Context, key, input string) (Result, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return Result{}, errors.New("请粘贴主页链接或输入账号 ID")
	}

	if key == "wechat" {
		return resolveWeChat(input)
	}

	// A bare handle or numeric ID is accepted as-is.
	if !strings.Contains(input, "://") && !strings.Contains(input, ".") {
		id := strings.TrimPrefix(input, "@")
		if !validID(id) {
			return Result{}, errors.New("账号 ID 含有不支持的字符")
		}
		return Result{Platform: key, ID: id, Label: labelFor(key, id)}, nil
	}

	raw := input
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}

	u, err := url.Parse(raw)
	if err != nil {
		return Result{}, fmt.Errorf("链接格式不正确: %w", err)
	}

	host := strings.ToLower(u.Hostname())
	detected := detect(host)
	if key == "" {
		key = detected
	}
	if key == "" {
		return Result{}, errors.New("无法识别是哪个平台的链接")
	}
	if detected != "" && detected != key {
		return Result{}, fmt.Errorf("这是 %s 的链接，不是 %s", nameOf(detected), nameOf(key))
	}

	if isShortHost(host) {
		final, err := follow(ctx, raw)
		if err != nil {
			return Result{}, fmt.Errorf("短链接解析失败，请打开 App 复制完整主页链接: %w", err)
		}
		u, err = url.Parse(final)
		if err != nil {
			return Result{}, err
		}
	}

	id, label, note, err := extract(key, u)
	if err != nil {
		return Result{}, err
	}
	return Result{Platform: key, ID: id, Label: label, Note: note}, nil
}

func resolveWeChat(input string) (Result, error) {
	if strings.Contains(input, "u.wechat.com") || strings.Contains(input, "weixin.qq.com") {
		u, err := url.Parse(ensureScheme(input))
		if err == nil {
			return Result{Platform: "wechat", ID: u.String(), Label: "微信二维码", Note: "这是二维码链接，请让 App 保存并展示二维码"}, nil
		}
	}
	// A WeChat ID is not a URL; keep it verbatim.
	id := strings.TrimSpace(input)
	if id == "" {
		return Result{}, errors.New("请输入微信号或粘贴微信二维码链接")
	}
	return Result{Platform: "wechat", ID: id, Label: id, Note: "微信只能复制微信号或扫码，无法直接打开主页"}, nil
}

func extract(key string, u *url.URL) (id, label, note string, err error) {
	path := strings.TrimSuffix(u.Path, "/")
	host := strings.ToLower(u.Hostname())

	switch key {
	case "weibo":
		for _, re := range []*regexp.Regexp{
			regexp.MustCompile(`/u/(\d+)`),
			regexp.MustCompile(`/(\d{6,})$`),
		} {
			if m := re.FindStringSubmatch(path); len(m) == 2 {
				return m[1], "uid:" + m[1], "", nil
			}
		}
		if uid := u.Query().Get("uid"); uid != "" {
			return uid, "uid:" + uid, "", nil
		}
		return "", "", "", errors.New("链接里没有找到微博数字 UID，请在微博里打开“分享 → 复制链接”")

	case "douyin":
		if m := regexp.MustCompile(`/user/([A-Za-z0-9_-]+)`).FindStringSubmatch(path); len(m) == 2 {
			return m[1], labelFor(key, m[1]), "", nil
		}
		if m := regexp.MustCompile(`/share/user/(\d+)`).FindStringSubmatch(path); len(m) == 2 {
			return m[1], "uid:" + m[1], "", nil
		}
		return "", "", "", errors.New("链接里没有找到抖音用户 ID；如果只看到“抖音号”，请在抖音里复制主页链接")

	case "kuaishou":
		if m := regexp.MustCompile(`/profile/([A-Za-z0-9_-]+)`).FindStringSubmatch(path); len(m) == 2 {
			return m[1], labelFor(key, m[1]), "", nil
		}
		if m := regexp.MustCompile(`/user/([A-Za-z0-9_-]+)`).FindStringSubmatch(path); len(m) == 2 {
			return m[1], labelFor(key, m[1]), "", nil
		}
		return "", "", "", errors.New("链接里没有找到快手用户 ID，请复制完整主页链接")

	case "x":
		handle := strings.TrimPrefix(path, "/")
		handle = strings.Split(handle, "/")[0]
		if handle == "" || strings.EqualFold(handle, "home") || strings.EqualFold(handle, "explore") {
			return "", "", "", errors.New("请粘贴个人主页链接，例如 x.com/yourname")
		}
		return handle, "@" + handle, "", nil

	case "xiaohongshu":
		if m := regexp.MustCompile(`/user/profile/([A-Za-z0-9]+)`).FindStringSubmatch(path); len(m) == 2 {
			return m[1], labelFor(key, m[1]), "", nil
		}
		return "", "", "", errors.New("链接里没有找到小红书用户 ID")

	case "bilibili":
		if m := regexp.MustCompile(`/(\d+)`).FindStringSubmatch(host + path); len(m) == 2 {
			return m[1], "mid:" + m[1], "", nil
		}
		return "", "", "", errors.New("链接里没有找到 B 站 UID")
	}
	return "", "", "", fmt.Errorf("不支持解析 %s 链接", key)
}

func detect(host string) string {
	switch {
	case hostIs(host, "x.com"), hostIs(host, "twitter.com"):
		return "x"
	case hostIs(host, "weibo.com"), hostIs(host, "weibo.cn"):
		return "weibo"
	case hostIs(host, "douyin.com"), hostIs(host, "iesdouyin.com"):
		return "douyin"
	case hostIs(host, "kuaishou.com"), hostIs(host, "gifshow.com"):
		return "kuaishou"
	case hostIs(host, "xiaohongshu.com"), hostIs(host, "xhslink.com"):
		return "xiaohongshu"
	case hostIs(host, "bilibili.com"), host == "b23.tv":
		return "bilibili"
	case hostIs(host, "u.wechat.com"), hostIs(host, "weixin.qq.com"):
		return "wechat"
	}
	return ""
}

func hostIs(host, domain string) bool {
	return host == domain || strings.HasSuffix(host, "."+domain)
}

func isShortHost(host string) bool {
	switch host {
	case "v.douyin.com", "v.kuaishou.com", "xhslink.com", "b23.tv", "t.cn", "weibo.cn":
		return true
	}
	return false
}

func follow(ctx context.Context, raw string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return "", err
	}
	// Many short-link services serve a different page to desktop UAs.
	req.Header.Set("User-Agent", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36")
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	if resp.Request != nil && resp.Request.URL != nil {
		return resp.Request.URL.String(), nil
	}
	return raw, nil
}

func ensureScheme(s string) string {
	if strings.Contains(s, "://") {
		return s
	}
	return "https://" + s
}

func validID(id string) bool {
	if id == "" || len(id) > 128 {
		return false
	}
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' || r == '.' || r == '@' {
			continue
		}
		return false
	}
	return true
}

func labelFor(key, id string) string {
	switch key {
	case "x":
		return "@" + strings.TrimPrefix(id, "@")
	case "weibo":
		return "uid:" + id
	case "bilibili":
		return "mid:" + id
	default:
		return id
	}
}

func nameOf(key string) string {
	if p, ok := byKey[key]; ok {
		return p.Name
	}
	return key
}
