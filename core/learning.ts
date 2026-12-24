import type { Config } from "./model";
import { sourceHost } from "./fingerprint";

export function suggestions(config: Config) {
  const counts = new Map<string, Set<string>>();
  if (config.learning)
    for (const [host, site] of Object.entries(config.sites)) {
      for (const rule of site.rules ?? []) {
        const key = rule.data.pattern;
        if (!key) continue;
        const [, shape, placement, , marker] = key.split("|");
        // 单个通用素材域名不足以判断同一 CDN 上的所有图片。
        if (!shape && !marker && placement !== "fixed") continue;
        if (
          !rule.enabled ||
          rule.kind !== "hide" ||
          config.approved.includes(key) ||
          config.dismissed.includes(key)
        )
          continue;
        const hosts = counts.get(key) ?? new Set<string>();
        hosts.add(host);
        counts.set(key, hosts);
      }
    }
  return [...counts]
    .filter(([, hosts]) => hosts.size >= 3)
    .map(([pattern, hosts]) => ({ pattern, hosts: [...hosts] }));
}

// 跨站只共享结构和公开主机名，不保存链接参数、正文或元素位置。
export function patternFor(el: Element) {
  if (
    !el.matches("div,aside,section,li,article,span,a,img,iframe,video") ||
    el.closest("nav,form,header,[role=navigation]") ||
    el.querySelector("input,form,nav,textarea,main")
  )
    return "";
  const source = sourceHost(el);
  const external = source && source !== location.hostname ? source : "";
  const shape = Array.from(el.children)
    .slice(0, 5)
    .map((child) => child.localName)
    .join("/");
  const style = getComputedStyle(el);
  const kind = style.position === "fixed" ? "fixed" : "inline";
  const marker = Array.from(el.classList)
    .filter((name) =>
      /adverts?|sponsor|promo|banner|(^|[-_])ads?([-_]|$)/i.test(name),
    )
    .sort()
    .join(".");
  if (
    !external &&
    !marker &&
    !(kind === "fixed" && el.querySelector("a[href] img"))
  )
    return "";
  const key = [el.localName, shape, kind, external, marker].join("|");
  return key.length <= 320 ? key : "";
}

// 仅比较用户选中过且浏览器允许读取的图片。量化缩略图只保存在本地规则中。
export function visualKey(el: Element) {
  if (
    !(el instanceof HTMLImageElement) ||
    el.naturalWidth < 48 ||
    el.naturalHeight < 24
  )
    return "";
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const context = canvas.getContext("2d");
  if (!context) return "";
  try {
    context.drawImage(el, 0, 0, 8, 8);
    const pixels = context.getImageData(0, 0, 8, 8).data;
    const values = [];
    for (let i = 0; i < pixels.length; i += 4)
      values.push(
        (pixels[i]! >> 5) * 32 +
          (pixels[i + 1]! >> 5) * 4 +
          (pixels[i + 2]! >> 6),
      );
    if (new Set(values).size < 6) return "";
    return (
      Math.round((10 * el.naturalWidth) / el.naturalHeight) +
      ":" +
      btoa(String.fromCharCode(...values))
    );
  } catch {
    return "";
  }
}
