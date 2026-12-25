import { challengeFrames } from "../core/cloudflare";
import { onContentPage } from "../core/content-runtime";

export default defineContentScript({
  matches: ["*://*/*"],
  excludeMatches: challengeFrames,
  runAt: "document_start",
  allFrames: true,
  matchOriginAsFallback: true,
  main: onContentPage(({ ctx, send, listen }) => {
    const disposeEvent =
      "cleanpage:dispose:" +
      crypto.getRandomValues(new Uint32Array(2)).join("-");
    ctx.onInvalidated(() => {
      // WXT 在重复注入时也会中止旧消息桥，此时新实例继续复用页面代理。
      if (!chrome.runtime?.id) window.dispatchEvent(new Event(disposeEvent));
    });
    let revision = 0;
    async function sync() {
      const current = ++revision;
      const policy = await send({ type: "policy" });
      if (policy?.level && current === revision)
        window.dispatchEvent(
          new CustomEvent("cleanpage:policy", {
            detail: { ...policy, disposeEvent },
          }),
        );
    }
    ctx.addEventListener(window, "cleanpage:ready", sync, { once: true });
    listen((action) => {
      if (action === "refresh") void sync();
    });
    void sync();
    let last = -1000;
    ctx.addEventListener(window, "cleanpage:blocked", (event) => {
      if (performance.now() - last < 250) return;
      last = performance.now();
      const { url, reason } = (event as CustomEvent).detail ?? {};
      if (typeof url !== "string" || typeof reason !== "string") return;
      void send({
        type: "log",
        kind: "navigation",
        reason: reason.slice(0, 60),
        url,
      });
    });
  }),
});
