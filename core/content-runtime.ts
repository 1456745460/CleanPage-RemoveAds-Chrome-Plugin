import type { ContentScriptContext } from "wxt/utils/content-script-context";
import { onRegularPage } from "./cloudflare";

function contentRuntime(ctx: ContentScriptContext) {
  // 扩展可能在检查之后、调用时或等待响应期间重载。
  async function request<T>(operation: () => Promise<T>) {
    if (ctx.isInvalid) return;
    try {
      const result = await operation();
      if (ctx.isValid) return result;
    } catch (error) {
      if (ctx.isInvalid) return;
      if (
        error instanceof Error &&
        error.message.includes("Extension context invalidated")
      ) {
        ctx.abort();
        return;
      }
      console.warn("净界扩展请求失败", error);
    }
  }
  function send(message: object) {
    return request(() => chrome.runtime.sendMessage(message));
  }
  function listen(onAction: (action: string) => void) {
    if (ctx.isInvalid) return;
    const listener = (message: { action: string }) => {
      if (ctx.isValid) onAction(message.action);
    };
    chrome.runtime.onMessage.addListener(listener);
    ctx.onInvalidated(() => {
      if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(listener);
    });
  }
  return { ctx, request, send, listen };
}

export type ContentRuntime = ReturnType<typeof contentRuntime>;

export function onContentPage(start: (runtime: ContentRuntime) => void) {
  return onRegularPage((ctx: ContentScriptContext) => {
    if (ctx.isInvalid) return;
    // WXT 在读取 isInvalid 时检测 runtime.id，并触发所有清理回调。
    const check = () => {
      void ctx.isInvalid;
    };
    ctx.addEventListener(window, "pageshow", check);
    ctx.addEventListener(window, "focus", check);
    ctx.addEventListener(window, "pointerdown", check, { capture: true });
    // 同一文档内的过滤器和消息桥各有自己的 WXT 上下文。
    ctx.addEventListener(window, "cleanpage:check-context", check);
    ctx.onInvalidated(() => {
      if (!chrome.runtime?.id)
        window.dispatchEvent(new Event("cleanpage:check-context"));
    });
    start(contentRuntime(ctx));
  });
}
