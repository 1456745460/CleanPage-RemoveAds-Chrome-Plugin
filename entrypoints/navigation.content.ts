import { challengeFrames, onRegularPage } from "../core/cloudflare";
import { blockPopup } from "../core/intent";
import type { Site } from "../core/model";
export default defineContentScript({
  matches: ["*://*/*"],
  excludeMatches: challengeFrames,
  runAt: "document_start",
  world: "MAIN",
  allFrames: true,
  matchOriginAsFallback: true,
  main: onRegularPage(() => {
    // 已挂载的宿主后来创建影子树时，普通 MutationObserver 收不到通知。
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      if (init.mode === "open")
        this.dispatchEvent(
          new Event("cleanpage:shadow", { bubbles: true, composed: true }),
        );
      return root;
    };
    // The first click can precede the service worker's policy response.
    let popupDomains = new Set(["tsyndicate.com"]);
    let policy: Pick<Site, "enabled" | "level" | "allow"> = {
      enabled: true,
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
        typeof policy & { popupDomains: string[] }
      >;
      policy = detail;
      popupDomains = new Set(detail.popupDomains);
    }
    window.addEventListener("cleanpage:policy", configure);
    window.dispatchEvent(new Event("cleanpage:ready"));
    const now = () => performance.now();
    let traversal = -Infinity;
    window.addEventListener(
      "popstate",
      () => {
        traversal = now();
      },
      true,
    );
    const notify = (url: string, reason: string) =>
      window.dispatchEvent(
        new CustomEvent("cleanpage:blocked", { detail: { url, reason } }),
      );
    function blockedDestination(url: URL) {
      if (!policy.enabled || !["https:", "http:"].includes(url.protocol))
        return false;
      const host = url.hostname.replace(/\.$/, "");
      if (host === location.hostname || policy.allow.includes(host))
        return false;
      let domain = host;
      while (domain.includes(".")) {
        if (popupDomains.has(domain)) {
          notify(url.href, "广告弹窗域名");
          return true;
        }
        domain = domain.slice(domain.indexOf(".") + 1);
      }
      return false;
    }
    function linkUrl(link: HTMLAnchorElement | HTMLAreaElement | null) {
      const href = link?.href;
      return typeof href === "string" && URL.canParse(href)
        ? new URL(href)
        : null;
    }
    // Detached anchors never dispatch their click through the window.
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      const url = !this.isConnected && linkUrl(this);
      if (url && blockedDestination(url)) return;
      click.call(this);
    };
    function cancelAdLink(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      const target = event.composedPath()[0];
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[href],area[href]");
      const url = linkUrl(link);
      if (!url || !policy.enabled) return;
      if (blockedDestination(url)) {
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
    window.addEventListener("click", cancelAdLink);
    window.addEventListener("auxclick", cancelAdLink, true);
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
        if (url && blockedDestination(url)) {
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
      true,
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
    navigation?.addEventListener("navigate", (event) => {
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
    });
    const open = window.open;
    window.open = function (url, target, features) {
      if (!policy.enabled) return open.call(window, url, target, features);
      let dest: URL;
      try {
        dest = new URL(String(url || "about:blank"), location.href);
      } catch {
        return null;
      }
      const external = dest.hostname !== location.hostname;
      if (blockedDestination(dest)) return null;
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
  }),
});
