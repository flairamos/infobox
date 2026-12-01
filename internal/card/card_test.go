package card

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"strings"
	"testing"

	"infobox/internal/model"
)

func testDevice(t *testing.T) model.Device {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return model.Device{
		ID:         "d_test",
		PublicKey:  base64.RawURLEncoding.EncodeToString(pub),
		PrivateKey: base64.RawURLEncoding.EncodeToString(priv),
	}
}

func TestSignVerifyRoundTrip(t *testing.T) {
	dev := testDevice(t)
	p := model.Profile{
		Name:     "张三",
		Bio:      "测试",
		WeChatID: "zhangsan",
		Tags:     []model.TagScore{{Name: "科技", Value: 80}},
		Accounts: []model.Account{{Platform: "x", ID: "zhangsan", Label: "@zhangsan"}},
	}
	out, err := FromProfile(p, dev)
	if err != nil {
		t.Fatal(err)
	}
	if !Verify(out) {
		t.Fatal("freshly signed card must verify")
	}

	raw, err := Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	decoded, ok, err := Decode(string(raw))
	if err != nil || !ok {
		t.Fatalf("decode failed: %v ok=%v", err, ok)
	}
	if decoded.Name != "张三" {
		t.Errorf("name = %q", decoded.Name)
	}
}

func TestTamperRejected(t *testing.T) {
	dev := testDevice(t)
	out, err := FromProfile(model.Profile{Name: "A"}, dev)
	if err != nil {
		t.Fatal(err)
	}
	out.Name = "B"
	if Verify(out) {
		t.Fatal("tampered card must not verify")
	}
}

func TestShareURLFragments(t *testing.T) {
	dev := testDevice(t)
	out, err := FromProfile(model.Profile{Name: "A"}, dev)
	if err != nil {
		t.Fatal(err)
	}
	url, err := ShareURL("https://example.com/c", out)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(url, "#d=") {
		t.Fatalf("share URL must use a fragment: %s", url)
	}
	decoded, ok, err := Decode(url)
	if err != nil || !ok {
		t.Fatalf("decode share URL: %v ok=%v", err, ok)
	}
	if decoded.Name != "A" {
		t.Errorf("name = %q", decoded.Name)
	}
}

func TestDecodeRawBase64(t *testing.T) {
	dev := testDevice(t)
	out, err := FromProfile(model.Profile{Name: "B"}, dev)
	if err != nil {
		t.Fatal(err)
	}
	enc, err := Encode(out)
	if err != nil {
		t.Fatal(err)
	}
	decoded, ok, err := Decode(enc)
	if err != nil || !ok || decoded.Name != "B" {
		t.Fatalf("decode base64: %v ok=%v name=%q", err, ok, decoded.Name)
	}
}
