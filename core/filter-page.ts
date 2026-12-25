import type { Rule, Site } from "./model";
import type { ContentRuntime } from "./content-runtime";
import { fingerprint, matchRule, sourceHost } from "./fingerprint";

import { frameLayout } from "./frame-layout";
import { marker, visibility } from "./visibility";
import { patternFor, visualKey } from "./learning";
import { adVideo, videoLayer, watchVideo } from "./video";
import {
  assess,
  protectedContent,
  blockingNotice,
  candidateSelector,
  dialogSelector,
  type DetectionSettings,
} from "./detection";
const appPanel =
  ':is(div,aside,section):not([role]):is([aria-label],:has(> a[title])):has(> a[href][target="_blank"])';
const appDownload =
  /\bapp\s*(下载|下載)|(应用|應用)(下载|下載)|(下载|下載|download)\s*(the\s+)?app\b/i;

function isAppPromotion(panel: Element) {
  const links = Array.from(
    panel.querySelectorAll<HTMLAnchorElement>("a[href]"),
  );
  const first = links[0];
  if (
    !first ||
    !/^https?:$/.test(first.protocol) ||
    first.hostname === location.hostname
  )
    return false;
  // 只处理单一外链的下载浮层，保留混合导航和正文中的下载入口。
  if (links.some((link) => link.href !== first.href)) return false;
  if (
    !appDownload.test(panel.getAttribute("aria-label") ?? "") &&
    !links.some((link) => appDownload.test(link.title))
  )
    return false;
  return (
    !panel.querySelector("nav,form,input,textarea,select,article") &&
    getComputedStyle(panel).position === "fixed"
  );
}

export const canSelect = (el: Element) =>
  el.isConnected &&
  el.ownerDocument === document &&
  (document.body?.contains(el) || el.getRootNode() instanceof ShadowRoot) &&
  !el.matches("body,script,link,style,meta,noscript,template");
export type Hit = { label: string; id?: string };
export function createFilter(runtime: ContentRuntime) {
  const { ctx, send } = runtime;
  const display = visibility();
  let settings: DetectionSettings;
  let shadows = new WeakSet<ShadowRoot>();
  let videos = new WeakSet<HTMLVideoElement>();
  let playback = new AbortController();
  let suspected = new WeakMap<Element, number>();
  let visualRules = new Map<string, Rule>();
  let sourcesCache = new Map<string, boolean>();
  let patterns = new Set<string>();
  let site: Site;
  let cosmetic = false;
  const queries: string[] = [];
  const simple = new Set<string>();
  let rules: Rule[] = [];
  const hidden = new Map<Element, Hit>();
  const wrappers = new Set<Element>();
  const temporary = new Set<Element>();
  const restored = new WeakSet<Element>();
  let exempt = new WeakSet<Element>();
  let reviewing = false;
  const pending = new Set<Element>();
  const parents = new Set<Element>();
  const frames = frameLayout(ctx, (el) => {
    if (site?.enabled) {
      parents.add(el);
      schedule();
    }
  });
  let frame = 0;
  function schedule() {
    if (frame || ctx.isInvalid) return;
    const run = () => {
      frame = 0;
      if (ctx.isInvalid) return;
      scan(pending, parents);
      pending.clear();
      parents.clear();
    };
    // 整个 iframe 折叠后，浏览器可能暂停其动画帧，正文回填仍要及时恢复。
    frame =
      window === parent
        ? requestAnimationFrame(run)
        : window.setTimeout(run, 16);
  }
  function queueParents(el: Element | null) {
    for (
      let parent = el;
      parent && parent !== document.body;
      parent = parent.parentElement
    )
      parents.add(parent);
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target;
      if (record.type === "attributes" && target instanceof Element) {
        const attr = record.attributeName;
        if (attr === marker) {
          display.repair(target);
          continue;
        }
        if (attr === "style") {
          if (
            display.has(target) &&
            target.getRootNode() instanceof ShadowRoot
          ) {
            display.repair(target);
            continue;
          }
          if (target === document.body || target === document.documentElement) {
            schedule();
            continue;
          }
          // 动画的样式变化只需复查元素本身。
          parents.add(target);
          continue;
        }
        pending.add(target);
        queueParents(target.parentElement);
      } else {
        for (const node of record.addedNodes)
          if (node instanceof Element) pending.add(node);
        if (target instanceof Element) queueParents(target);
        if (target instanceof Text) queueParents(target.parentElement);
      }
    }
    if (
      parents.size ||
      pending.size ||
      records.some(
        (r) =>
          r.removedNodes.length ||
          (r.type !== "attributes" &&
            (r.target === document.body ||
              r.target.parentNode === document.body)),
      )
    )
      schedule();
  });
  const observeOptions: MutationObserverInit = {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      marker,
      "class",
      "id",
      "style",
      "hidden",
      "open",
      "aria-modal",
      "aria-hidden",
      "aria-label",
      "role",
      "rel",
      "src",
      "href",
      "title",
      "target",
      "data-testid",
      "data-ad-slot",
      "data-ad-client",
      "data-ad-format",
      "data-ad-unit",
      "data-ad-size",
      "data-ssp-position",
      "data-ssp-role",
      "data-ssp-slot-key",
      "data-campaign-id",
      "data-creative-id",
      "data-ad-id",
      "data-ad-video",
      "data-ad-type",
      "data-video-type",
      "data-player-ad",
      "data-ad-click",
      "data-tracker-key",
    ],
  };
  ctx.addEventListener(
    window,
    "cleanpage:shadow",
    (event) => {
      const target = event.composedPath()[0];
      if (site?.enabled && target instanceof Element && target.shadowRoot) {
        pending.add(target);
        schedule();
      }
    },
    { capture: true },
  );
  function imageLoaded(event: Event) {
    if (visualRules.size && event.target instanceof HTMLImageElement) {
      pending.add(event.target);
      schedule();
    }
  }
  ctx.addEventListener(document, "load", imageLoaded, { capture: true });
  function render() {
    const next = reviewing
      ? new Set<Element>()
      : new Set([...hidden.keys(), ...wrappers]);
    frames.update(next);
    display.apply(next, !reviewing && cosmetic && site.adLevel !== "soft");
    if (!reviewing && settings?.video)
      for (const el of hidden.keys()) {
        if (el instanceof HTMLVideoElement && el.matches(adVideo) && !el.paused)
          el.pause();
      }
  }
  function scan(roots: Set<Element> | Element[], shallow = new Set<Element>()) {
    const lookups = new Map<string, Element[]>();
    const hits = new Map<Element, Hit>();
    const touched = new Set<Element>();
    const elementRules = rules.filter((rule) => rule.kind !== "source");
    const tags = new Set(elementRules.map((rule) => rule.data.tag));
    const sources = rules.filter((rule) => rule.kind === "source");
    const deep = roots instanceof Set ? roots : new Set(roots);
    const rootsToVisit = new Set([...deep, ...shallow]);
    for (const root of rootsToVisit) {
      for (
        let parent = root.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        if (deep.has(parent)) {
          rootsToVisit.delete(root);
          break;
        }
      }
    }
    const intelligent = cosmetic && site.adLevel !== "soft";
    const enableVideo = cosmetic && settings.video;
    function inspect(el: Element) {
      if (cosmetic && el instanceof HTMLIFrameElement && frames.inspect(el))
        hits.set(el, { label: "纯广告内嵌页" });
      if (enableVideo && el instanceof HTMLVideoElement) {
        if (!videos.has(el)) {
          videos.add(el);
          watchVideo(
            el,
            runtime,
            playback.signal,
            () => !reviewing && hidden.has(el) && el.matches(adVideo),
          );
        }
        if (el.matches(adVideo)) hits.set(el, { label: "独立视频广告" });
      }
      if (
        enableVideo &&
        el.matches(videoLayer) &&
        !el.querySelector("video:not(" + adVideo + ")") &&
        !protectedContent(el)
      )
        hits.set(el, { label: "视频贴片或暂停广告" });
      if (intelligent) {
        if (el.matches(appPanel) && isAppPromotion(el))
          hits.set(el, { label: "应用下载浮窗" });
        if (el.matches(dialogSelector) && blockingNotice(el, site.adLevel))
          hits.set(el, { label: "广告屏蔽提示" });
        if (el.matches(candidateSelector)) {
          const result = assess(el, settings.feedback);
          if (result?.source && result.source !== location.hostname) {
            if (sourcesCache.get(result.source)) result.score += 40;
            else if (!sourcesCache.has(result.source)) {
              const group = lookups.get(result.source) ?? [];
              group.push(el);
              lookups.set(result.source, group);
            }
          }
          if (result && result.score >= 40) {
            suspected.set(el, result.score);
            if (result.score >= (site.adLevel === "strict" ? 60 : 80))
              hits.set(el, { label: "推广特征 " + result.score + " 分" });
          } else suspected.delete(el);
        }
      }
      if (patterns.size && patternTags.has(el.localName)) {
        const key = patternFor(el);
        if (patterns.has(key) && !protectedContent(el))
          hits.set(el, { label: "已确认的跨站规则" });
      }
      if (visualRules.size && el instanceof HTMLImageElement) {
        const rule = visualRules.get(visualKey(el));
        if (rule) hits.set(el, rule);
      }
    }
    const patternTags = new Set(
      [...patterns]
        .map((key) => key.split("|")[0]!)
        .filter((tag) => /^[a-z]+$/.test(tag)),
    );
    const candidates = [
      ...(cosmetic ? ["iframe"] : []),
      ...(intelligent ? [appPanel, dialogSelector, candidateSelector] : []),
      ...(enableVideo ? ["video", videoLayer] : []),
      ...(visualRules.size ? ["img"] : []),
      ...patternTags,
    ].join(",");
    for (const root of rootsToVisit) {
      if (!root.isConnected) continue;
      const descendants = deep.has(root);
      if (descendants) {
        // querySelectorAll 不跨影子边界，逐棵注册并加入同一轮扫描。
        function discover(el: Element) {
          const tree = el.shadowRoot;
          if (!tree) return;
          if (site.enabled && !shadows.has(tree)) {
            shadows.add(tree);
            observer.observe(tree, observeOptions);
            tree.addEventListener("load", imageLoaded, {
              capture: true,
              signal: playback.signal,
            });
          }
          for (const child of tree.children) {
            deep.add(child);
            rootsToVisit.add(child);
          }
        }
        discover(root);
        for (const el of root.querySelectorAll("*")) discover(el);
      }
      if (candidates) {
        if (root.matches(candidates) || !descendants) inspect(root);
        if (descendants)
          for (const el of root.querySelectorAll(candidates)) inspect(el);
      }
      if (simple.size) {
        const inspect = (el: Element) => {
          if (
            simple.has("#" + el.id) ||
            Array.from(el.classList).some((name) => simple.has("." + name))
          )
            hits.set(el, { label: "订阅规则" });
        };
        inspect(root);
        if (descendants)
          for (const el of root.querySelectorAll("[id],[class]")) inspect(el);
      }
      for (const query of queries) {
        if (root.matches(query)) hits.set(root, { label: "订阅规则" });
        if (descendants)
          for (const el of root.querySelectorAll(query))
            hits.set(el, { label: "订阅规则" });
      }
      if (rules.length) {
        const inspect = (el: Element) => {
          let rule = tags.has(el.localName)
            ? matchRule(fingerprint(el), elementRules)
            : undefined;
          if (
            !rule &&
            sources.length &&
            el.matches("img,iframe,video,a[href]")
          ) {
            const host = sourceHost(el);
            rule = sources.find((rule) => rule.data.host === host);
          }
          if (rule?.kind === "keep") exempt.add(el);
          else {
            exempt.delete(el);
            if (rule) hits.set(el, rule);
          }
        };
        inspect(root);
        if (descendants)
          for (const el of root.querySelectorAll("*")) inspect(el);
      }
      if (descendants) {
        for (const el of hidden.keys()) if (root.contains(el)) touched.add(el);
      } else touched.add(root);
    }
    if (lookups.size) {
      const cache = sourcesCache;
      const hosts = [...lookups.keys()];
      void send({ type: "sources", hosts }).then((matches: boolean[]) => {
        if (cache !== sourcesCache || !Array.isArray(matches)) return;
        hosts.forEach((host, i) => {
          cache.set(host, !!matches[i]);
          if (matches[i])
            for (const el of lookups.get(host)!)
              if (el.isConnected) parents.add(el);
        });
        if (parents.size) schedule();
      });
    }
    for (const el of hidden.keys()) if (!el.isConnected) touched.add(el);
    for (const el of temporary) {
      if (el.isConnected) hits.set(el, { label: "临时隐藏" });
      else temporary.delete(el);
    }
    for (const el of touched)
      if (!hits.has(el) || exempt.has(el) || restored.has(el)) {
        hidden.delete(el);
      }
    let count = 0;
    for (const [el, hit] of hits) {
      if (!canSelect(el) || exempt.has(el) || restored.has(el)) continue;
      if (!hidden.has(el)) count++;
      hidden.set(el, hit);
    }
    wrappers.clear();
    // 仅折叠没有正文或其他可见子节点的空容器。
    for (const el of hidden.keys()) {
      let parent = el.parentElement;
      while (
        parent?.matches("div,aside,section,li,span") &&
        !parent.shadowRoot &&
        !exempt.has(parent) &&
        !restored.has(parent)
      ) {
        if (
          Array.from(parent.childNodes).some((node) =>
            node instanceof Element
              ? !node.matches("script,style,template") &&
                !hidden.has(node) &&
                !wrappers.has(node)
              : node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          )
        )
          break;
        wrappers.add(parent);
        parent = parent.parentElement;
      }
    }
    render();
    if (count)
      void send({
        type: "log",
        kind: "element",
        reason: hits.values().next().value?.label || "隐藏元素",
        count,
      });
  }
  function stop() {
    playback.abort();
    observer.disconnect();
    if (window === parent) cancelAnimationFrame(frame);
    else clearTimeout(frame);
    frame = 0;
    pending.clear();
    parents.clear();
  }
  ctx.onInvalidated(() => {
    stop();
    display.dispose();
  });
  function refresh(
    next: Site,
    selectors: string[],
    options: DetectionSettings,
  ) {
    sourcesCache = new Map();
    suspected = new WeakMap();
    settings = options;
    shadows = new WeakSet();
    videos = new WeakSet();
    stop();
    playback = new AbortController();
    exempt = new WeakSet<Element>();
    site = next;
    cosmetic = site.enabled && settings.generic;
    rules = site.enabled ? site.rules.filter((rule) => rule.enabled) : [];
    patterns = new Set(cosmetic ? settings.approved : []);
    visualRules = new Map();
    if (settings.visual)
      for (const rule of rules)
        if (rule.kind === "hide" && rule.data.visual)
          visualRules.set(rule.data.visual, rule);
    simple.clear();
    queries.length = 0;
    const complex: string[] = [];
    if (site.enabled)
      for (const selector of selectors) {
        if (/^[.#][\w-]+$/.test(selector)) simple.add(selector);
        else complex.push(selector);
      }
    for (let i = 0; i < complex.length; i += 256) {
      const query = ":is(" + complex.slice(i, i + 256).join(",") + ")";
      try {
        document.body.matches(query);
        queries.push(query);
      } catch {
        /* 忽略语法损坏的订阅批次 */
      }
    }
    if (!site.enabled) temporary.clear();
    scan([document.body]);
    if (site.enabled && ctx.isValid) {
      observer.observe(document.body, observeOptions);
      observer.observe(document.documentElement, {
        attributeFilter: ["style", "class"],
      });
    }
  }
  function preview(active: boolean) {
    reviewing = active;
    render();
  }
  return {
    refresh,
    hidden,
    score: (el: Element) => suspected.get(el),
    preview,
    hide(el: Element) {
      temporary.add(el);
      restored.delete(el);
      scan([el]);
    },
    restore(el: Element) {
      temporary.delete(el);
      restored.add(el);
      scan([document.body]);
    },
    reset(el: Element) {
      restored.delete(el);
    },
  };
}
export type PageFilter = ReturnType<typeof createFilter>;
