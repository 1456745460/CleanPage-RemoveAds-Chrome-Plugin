import { challengeFrames, onRegularPage } from "../core/cloudflare";

export default defineContentScript({
  matches: ["*://*/*"],
  excludeMatches: challengeFrames,
  runAt: "document_start",
  allFrames: true,
  matchOriginAsFallback: true,
  main: onRegularPage(() => {
    async function sync() {
      const policy = await chrome.runtime.sendMessage({ type: "policy" });
      if (policy?.level)
        window.dispatchEvent(
          new CustomEvent("cleanpage:policy", { detail: policy }),
        );
    }
    window.addEventListener("cleanpage:ready", sync, { once: true });
    chrome.runtime.onMessage.addListener((message) => {
      if (message.action === "refresh") void sync();
    });
    void sync();
    let last = -1000;
    window.addEventListener("cleanpage:blocked", (event) => {
      if (performance.now() - last < 250) return;
      last = performance.now();
      const { url, reason } = (event as CustomEvent).detail ?? {};
      if (typeof url !== "string" || typeof reason !== "string") return;
      void chrome.runtime.sendMessage({
        type: "log",
        kind: "navigation",
        reason: reason.slice(0, 60),
        url,
      });
    });
  }),
});
