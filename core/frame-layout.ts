import { isChallengeFrame } from "./cloudflare";
import type { ContentScriptContext } from "wxt/utils/content-script-context";

// 仅允许一个子窗口报告它自身的占位状态。不向页面发送规则或网址。
export function frameLayout(
  ctx: ContentScriptContext,
  changed: (frame: HTMLIFrameElement) => void,
) {
  const owners = new WeakMap<Window, HTMLIFrameElement>();
  const collapsed = new WeakSet<HTMLIFrameElement>();
  let adOnly = false;
  function report() {
    if (window !== parent)
      parent.postMessage({ cleanpage: "frame-layout", adOnly }, "*");
  }
  function register(frame: HTMLIFrameElement) {
    if (isChallengeFrame(frame)) return;
    const child = frame.contentWindow;
    if (!child) return;
    owners.set(child, frame);
    child.postMessage({ cleanpage: "check-layout" }, "*");
  }
  ctx.addEventListener(window, "message", (event) => {
    if (event.data?.cleanpage === "check-layout" && event.source === parent) {
      report();
      return;
    }
    if (
      event.data?.cleanpage !== "frame-layout" ||
      typeof event.data.adOnly !== "boolean"
    )
      return;
    const frame = owners.get(event.source as Window);
    if (
      !frame ||
      !frame.isConnected ||
      event.source !== frame.contentWindow ||
      collapsed.has(frame) === event.data.adOnly
    )
      return;
    if (event.data.adOnly) collapsed.add(frame);
    else collapsed.delete(frame);
    changed(frame);
  });
  ctx.addEventListener(
    document,
    "load",
    (event) => {
      const frame = event.target;
      if (!(frame instanceof HTMLIFrameElement)) return;
      if (collapsed.delete(frame)) changed(frame);
      register(frame);
    },
    { capture: true },
  );
  return {
    inspect(frame: HTMLIFrameElement) {
      if (frame.contentWindow && !owners.has(frame.contentWindow))
        register(frame);
      return collapsed.has(frame);
    },
    update(hidden: Set<Element>) {
      if (window === parent) return;
      const nodes = Array.from(document.body.childNodes).filter((node) =>
        node instanceof Element
          ? !node.matches("script,style,link,meta,template,noscript")
          : node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      const next =
        nodes.length > 0 &&
        nodes.every((node) => node instanceof Element && hidden.has(node));
      if (next !== adOnly) {
        adOnly = next;
        report();
      }
    },
  };
}
