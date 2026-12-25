import {
  challengeFrames,
  navigationTiming,
  onRegularPage,
} from "../core/cloudflare";
import { blockPopup, noTabsTiming, popupDestination } from "../core/intent";
import type { Site } from "../core/model";

// 子文档继承上层沙箱。跨域时 frameElement 为 null，由消息桥下发顶层站点策略。
function sandboxBlocksPopups() {
  let owner: Window = window;
  while (true) {
    if (
      navigationTiming(owner)?.serverTiming.some(
        (entry) => entry.name === noTabsTiming,
      )
    )
      return true;
    const frame = owner.frameElement;
    if (!frame) return false;
    const sandbox = frame.getAttribute("sandbox");
    if (
      sandbox !== null &&
      !sandbox.toLowerCase().split(/\s+/).includes("allow-popups")
    )
      return true;
    owner = owner.parent;
  }
}

export default defineContentScript({
  matches: ["*://*/*"],
  excludeMatches: challengeFrames,
  runAt: "document_start",
  world: "MAIN",
  allFrames: true,
  matchOriginAsFallback: true,
  main: onRegularPage(() => {
    // MAIN 环境没有 WXT 上下文，同一文档只安装一次代理。
    const installed = Symbol.for("cleanpage.navigation");
    const page = window as Window & { [installed]?: boolean };
    if (page[installed]) return;
    const controller = new AbortController();
    const { signal } = controller;
    const capture = { capture: true, signal };
    // 已挂载的宿主后来创建影子树时，普通 MutationObserver 收不到通知。
    const attach = Element.prototype.attachShadow;
    const attachShadow: typeof attach = function (this: Element, init) {
      const root = attach.call(this, init);
      if (!signal.aborted && init.mode === "open")
        this.dispatchEvent(
          new Event("cleanpage:shadow", { bubbles: true, composed: true }),
        );
      return root;
    };
    // The first click can precede the service worker's policy response.
    let popupDomains = new Set(["tsyndicate.com"]);
    const sandboxed = sandboxBlocksPopups();
    let policy: Pick<Site, "enabled" | "level" | "allow" | "noNewTabs"> = {
      enabled: true,
      noNewTabs: false,
      level: "smart",
      allow: [],
    };
    let clicked = "",
      activated = 0,
      used = false,
      button = false,
      riskyClick = false;
    function configure(event: Event) {
      const { detail } = event as CustomEvent<
        typeof policy & { popupDomains: string[]; disposeEvent: string }
      >;
      policy = detail;
      popupDomains = new Set(detail.popupDomains);
      if (detail.disposeEvent?.startsWith("cleanpage:dispose:"))
        window.addEventListener(detail.disposeEvent, dispose, { signal });
    }
    window.addEventListener("cleanpage:policy", configure, { signal });
    const now = () => performance.now();
    let traversal = -Infinity;
    window.addEventListener(
      "popstate",
      () => {
        traversal = now();
      },
      capture,
    );
    const notify = (url: string, reason: string) =>
      window.dispatchEvent(
        new CustomEvent("cleanpage:blocked", { detail: { url, reason } }),
      );
    function blockedDestination(url: URL, target?: string) {
      if (!policy.enabled) return false;
      if ((sandboxed || policy.noNewTabs) && target && opensWindow(target)) {
        notify(url.href, "本站禁止新标签页");
        return true;
      }
      const ad = popupDestination(
        url,
        location.hostname,
        popupDomains,
        policy.allow,
      );
      if (!ad) return false;
      notify(url.href, ad === url.hostname ? "广告弹窗域名" : "广告中转链接");
      return true;
    }
    function opensWindow(target: string) {
      const name = target.toLowerCase();
      if (name === "_blank") return true;
      if (["_self", "_parent", "_top"].includes(name) || target === window.name)
        return false;
      return !Array.from(document.getElementsByName(target)).some(
        (el) => el instanceof HTMLIFrameElement,
      );
    }
    function elementTarget(el: Element) {
      return (
        el.getAttribute("target") ??
        document.querySelector<HTMLBaseElement>("base[target]")?.target
      );
    }
    function blockedForm(
      form: HTMLFormElement,
      submitter?: HTMLElement | null,
    ) {
      if (!policy.enabled || form.method === "dialog") return false;
      const target =
        submitter?.getAttribute("formtarget") ?? elementTarget(form);
      const action =
        submitter?.getAttribute("formaction") ?? form.getAttribute("action");
      const href = action || location.href;
      return (
        URL.canParse(href, document.baseURI) &&
        blockedDestination(new URL(href, document.baseURI), target)
      );
    }
    function cancelForm(event: SubmitEvent) {
      if (
        !event.defaultPrevented &&
        event.target instanceof HTMLFormElement &&
        blockedForm(event.target, event.submitter)
      )
        event.preventDefault();
    }
    window.addEventListener("submit", cancelForm, capture);
    window.addEventListener("submit", cancelForm, { signal });
    // submit() 跳过 submit 事件，requestSubmit() 和普通提交由事件处理。
    const submit = HTMLFormElement.prototype.submit;
    const submitForm = function (this: HTMLFormElement) {
      if (signal.aborted || !blockedForm(this)) submit.call(this);
    };
    function linkUrl(link: HTMLAnchorElement | HTMLAreaElement | null) {
      const href = link?.href;
      return typeof href === "string" && URL.canParse(href)
        ? new URL(href)
        : null;
    }
    // Detached anchors never dispatch their click through the window.
    const click = HTMLAnchorElement.prototype.click;
    const ownClick = Object.hasOwn(HTMLAnchorElement.prototype, "click");
    const clickLink = function (this: HTMLAnchorElement) {
      const url = !signal.aborted && !this.isConnected && linkUrl(this);
      if (url && blockedDestination(url, elementTarget(this))) return;
      click.call(this);
    };
    function cancelAdLink(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const target = event.composedPath()[0];
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[href],area[href]");
      const url = linkUrl(link);
      if (!link || !url || !policy.enabled) return;
      if (blockedDestination(url, elementTarget(link))) {
        event.preventDefault();
        return;
      }
      if (
        policy.level === "soft" ||
        policy.allow.includes(url.hostname) ||
        !event.isTrusted
      )
        return;
      if (
        event.type === "click" &&
        url.hostname !== location.hostname &&
        ((used && link?.target === "_blank") ||
          (clicked && clicked !== url.href && riskyClick))
      ) {
        event.preventDefault();
        notify(url.href, "点击后额外打开或改写的链接");
      }
    }
    // Recheck after page handlers in case they changed the link during the click.
    window.addEventListener("click", cancelAdLink, { signal });
    window.addEventListener("auxclick", cancelAdLink, capture);
    function transparentOverlay(el: Element) {
      const rect = el.getBoundingClientRect();
      if (rect.width * rect.height < innerWidth * innerHeight * 0.28)
        return false;
      const style = getComputedStyle(el);
      return (
        ["absolute", "fixed"].includes(style.position) &&
        Number(style.zIndex) > 20 &&
        (Number(style.opacity) < 0.08 ||
          (!el.childElementCount &&
            !el.textContent?.trim() &&
            style.backgroundColor === "rgba(0, 0, 0, 0)" &&
            style.backgroundImage === "none"))
      );
    }
    window.addEventListener(
      "click",
      (event) => {
        const el = event.composedPath()[0];
        if (!(el instanceof Element)) return;
        const anchor = el.closest<HTMLAnchorElement | HTMLAreaElement>(
          "a[href],area[href]",
        );
        const url = linkUrl(anchor);
        if (anchor && url && blockedDestination(url, elementTarget(anchor))) {
          // Keep the player's own click handler, cancel only browser navigation.
          event.preventDefault();
          return;
        }
        if (!event.isTrusted) {
          if (
            policy.enabled &&
            anchor?.target === "_blank" &&
            url &&
            blockPopup(
              policy.level,
              !!activated && !used && now() - activated < 1200,
              false,
              url.hostname !== location.hostname,
              policy.allow.includes(url.hostname),
            )
          ) {
            event.preventDefault();
            event.stopImmediatePropagation();
            notify(url.href, "脚本模拟点击打开标签页");
          } else if (anchor?.target === "_blank" && !event.defaultPrevented)
            used = true;
          return;
        }
        traversal = -Infinity;
        activated = now();
        used = false;
        clicked = url?.href ?? "";
        button = !!el.closest("button,[role=button],input");
        riskyClick =
          !!el.closest("video,audio,[data-player],.video-player") ||
          el === document.body ||
          /播放|下载|play|download/i.test(
            el.getAttribute("aria-label") || el.textContent?.slice(0, 30) || "",
          );
        if (
          policy.enabled &&
          policy.level !== "soft" &&
          url &&
          url.hostname !== location.hostname &&
          !policy.allow.includes(url.hostname) &&
          anchor &&
          (transparentOverlay(anchor) || transparentOverlay(el))
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          anchor.style.setProperty("pointer-events", "none", "important");
          notify(url.href, "透明覆盖层");
        }
      },
      capture,
    );
    const loginOrPayment = (url: URL) =>
      /\b(oauth2?|authorize|login|signin|pay|checkout)\b/i.test(
        url.hostname + url.pathname,
      );
    type NavigationEvent = Event & {
      destination: { url: string };
      navigationType: string;
      userInitiated: boolean;
      formData?: FormData;
    };
    const navigation = (window as Window & { navigation?: EventTarget })
      .navigation;
    function onNavigate(event: Event) {
      const nav = event as NavigationEvent;
      if (
        !policy.enabled ||
        policy.level === "soft" ||
        !nav.cancelable ||
        nav.defaultPrevented ||
        nav.navigationType === "traverse" ||
        nav.formData
      )
        return;
      const dest = new URL(nav.destination.url);
      if (blockedDestination(dest)) {
        nav.preventDefault();
        return;
      }
      if (
        !["http:", "https:"].includes(dest.protocol) ||
        dest.hostname === location.hostname ||
        policy.allow.includes(dest.hostname)
      )
        return;
      // 高风险播放、下载操作及已消费的点击额外跟踪延迟脚本跳转。
      const recent =
        !!activated && now() - activated < (riskyClick || used ? 5000 : 1200);
      if (
        !nav.userInitiated &&
        now() - traversal < 1200 &&
        !loginOrPayment(dest)
      ) {
        nav.preventDefault();
        notify(dest.href, "历史记录切换后的额外跳转");
        return;
      }
      if (recent && clicked === dest.href) return;
      if (nav.userInitiated && (!recent || (!clicked && !riskyClick && !used)))
        return;
      if (
        policy.level === "smart" &&
        (!recent || (!riskyClick && !clicked && !used) || loginOrPayment(dest))
      )
        return;
      nav.preventDefault();
      notify(dest.href, "非预期的跨站跳转");
    }
    navigation?.addEventListener("navigate", onNavigate, { signal });
    const open = window.open;
    const openWindow: typeof open = function (url, target, features) {
      if (signal.aborted || !policy.enabled)
        return open.call(window, url, target, features);
      let dest: URL;
      try {
        dest = new URL(String(url || "about:blank"), document.baseURI);
      } catch {
        return null;
      }
      const external = dest.hostname !== location.hostname;
      if (blockedDestination(dest, target || "_blank")) return null;
      if (
        target &&
        ["_self", "_parent", "_top"].includes(target.toLowerCase()) &&
        !external
      )
        return open.call(window, url, target, features);
      const active = !!activated && now() - activated < 1200 && !used;
      const explicit = active && dest.href === clicked;
      const trusted = policy.allow.includes(dest.hostname);
      const normalButton =
        policy.level === "smart" && active && button && loginOrPayment(dest);
      if (
        !normalButton &&
        blockPopup(policy.level, active, explicit, external, trusted)
      ) {
        notify(dest.href, active ? "点击目标与弹窗不符" : "未经点击打开窗口");
        return null;
      }
      used = true;
      return open.call(window, url, target, features);
    };
    function dispose() {
      controller.abort();
      delete page[installed];
      // 仅撤销自己的代理，保留网站随后安装的处理函数。
      if (window.open === openWindow) window.open = open;
      if (HTMLFormElement.prototype.submit === submitForm)
        HTMLFormElement.prototype.submit = submit;
      if (HTMLAnchorElement.prototype.click === clickLink) {
        if (ownClick) HTMLAnchorElement.prototype.click = click;
        else Reflect.deleteProperty(HTMLAnchorElement.prototype, "click");
      }
      if (Element.prototype.attachShadow === attachShadow)
        Element.prototype.attachShadow = attach;
    }
    page[installed] = true;
    Element.prototype.attachShadow = attachShadow;
    HTMLFormElement.prototype.submit = submitForm;
    HTMLAnchorElement.prototype.click = clickLink;
    window.open = openWindow;
    window.dispatchEvent(new Event("cleanpage:ready"));
  }),
});
