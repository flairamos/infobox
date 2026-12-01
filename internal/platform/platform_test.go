package platform

import (
	"context"
	"testing"
)

func TestBuild(t *testing.T) {
	cases := []struct {
		key  string
		id   string
		deep string
		web  string
	}{
		{"weibo", "1234567890", "sinaweibo://userinfo?uid=1234567890", "https://m.weibo.cn/u/1234567890"},
		{"douyin", "MS4wLjABAAAA", "snssdk1128://user/profile/MS4wLjABAAAA", "https://www.douyin.com/user/MS4wLjABAAAA"},
		{"kuaishou", "3xabc", "kwai://profile/3xabc", "https://www.kuaishou.com/profile/3xabc"},
		{"x", "@jack", "twitter://user?screen_name=jack", "https://x.com/jack"},
		{"xiaohongshu", "5fabc", "xhsdiscover://user/5fabc", "https://www.xiaohongshu.com/user/profile/5fabc"},
		{"bilibili", "12345", "bilibili://space/12345", "https://space.bilibili.com/12345"},
	}
	for _, tc := range cases {
		deep, web, err := Build(tc.key, tc.id)
		if err != nil {
			t.Fatalf("%s: %v", tc.key, err)
		}
		if deep != tc.deep || web != tc.web {
			t.Errorf("%s: got (%q, %q), want (%q, %q)", tc.key, deep, web, tc.deep, tc.web)
		}
	}

	deep, web, err := Build("wechat", "wxid")
	if err != nil || deep != "" || web != "" {
		t.Errorf("wechat must have no deep link, got (%q, %q, %v)", deep, web, err)
	}
}

func TestResolve(t *testing.T) {
	cases := []struct {
		key  string
		in   string
		want string
	}{
		{"x", "https://x.com/jack?s=20", "jack"},
		{"x", "@jack", "jack"},
		{"weibo", "https://weibo.com/u/1234567890", "1234567890"},
		{"weibo", "https://m.weibo.cn/u/1234567890", "1234567890"},
		{"douyin", "https://www.douyin.com/user/MS4wLjABAAAA_demo", "MS4wLjABAAAA_demo"},
		{"kuaishou", "https://www.kuaishou.com/profile/3xabc", "3xabc"},
		{"xiaohongshu", "https://www.xiaohongshu.com/user/profile/5fabc", "5fabc"},
		{"bilibili", "https://space.bilibili.com/12345", "12345"},
		{"wechat", "my_wx_id", "my_wx_id"},
	}
	for _, tc := range cases {
		got, err := Resolve(context.Background(), tc.key, tc.in)
		if err != nil {
			t.Fatalf("%s %q: %v", tc.key, tc.in, err)
		}
		if got.ID != tc.want {
			t.Errorf("%s %q: got %q, want %q", tc.key, tc.in, got.ID, tc.want)
		}
	}
}

func TestResolveRejectsWrongPlatform(t *testing.T) {
	if _, err := Resolve(context.Background(), "douyin", "https://x.com/jack"); err == nil {
		t.Fatal("expected a platform mismatch error")
	}
}

func TestSearch(t *testing.T) {
	if got := Search("douyin", "abc"); got != "snssdk1128://search?keyword=abc" {
		t.Errorf("unexpected search link: %q", got)
	}
	if got := Search("wechat", "abc"); got != "" {
		t.Errorf("wechat search must be empty, got %q", got)
	}
}
