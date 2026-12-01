export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // WebView clipboard permission can be denied; fall back to a hidden
    // textarea + execCommand, which works on older Android WebViews.
    try {
      const el = document.createElement("textarea");
      el.value = text;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.focus();
      el.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(el);
      return ok;
    } catch {
      return false;
    }
  }
}

export async function shareOrCopy(title: string, text: string, url: string): Promise<"shared" | "copied" | "failed"> {
  const nav = navigator as Navigator & {
    share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  };
  if (nav.share) {
    try {
      await nav.share({ title, text, url });
      return "shared";
    } catch {
      // User dismissed the sheet: fall through to copy.
    }
  }
  return (await copyText(url)) ? "copied" : "failed";
}
