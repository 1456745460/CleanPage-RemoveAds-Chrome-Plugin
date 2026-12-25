import type { Level } from "./model";

export const noTabsTiming = "cleanpage-no-new-tabs";

const redirectKey =
  /^(?:url|uri|u|to|next|target|dest(?:ination)?|redirect(?:_?ur[li]|_?to)?|link|goto|out|return(?:_?url)?)$/i;
const redirectPath =
  /\/(?:pop(?:up)?|go|out|jump|redirect|redir|away|forward|click)(?:[./]|$)/i;

function redirectUrl(value: string, base: URL) {
  // URLSearchParams 已解码一层。只在地址尚未成形时继续解码，保留内层参数边界。
  for (let i = 0; i < 3; i++) {
    if (/^(?:https?:\/\/|\/|\.{1,2}\/)/i.test(value))
      return URL.canParse(value, base) ? new URL(value, base) : undefined;
    if (!value.includes("%")) return;
    try {
      value = decodeURIComponent(value);
    } catch {
      return;
    }
  }
}

export function popupDestination(
  url: URL,
  currentHost: string,
  domains: ReadonlySet<string>,
  allow: readonly string[],
) {
  let remaining = 32;
  function inspect(target: URL, depth: number): string | undefined {
    if (!/^https?:$/.test(target.protocol)) return;
    const host = target.hostname.replace(/\.$/, "");
    if (allow.includes(host)) return;
    if (host !== currentHost) {
      let domain = host;
      while (domain.includes(".")) {
        if (domains.has(domain)) return host;
        domain = domain.slice(domain.indexOf(".") + 1);
      }
    }
    if (depth >= 4 || !target.search || target.search.length > 16384) return;
    if (/\/(?:share|sharer|search|intent)(?:[./]|$)/i.test(target.pathname))
      return;
    const redirect = redirectPath.test(target.pathname);
    for (const [key, value] of target.searchParams) {
      if (--remaining < 0) return;
      if (!redirect && !redirectKey.test(key)) continue;
      const nested = redirectUrl(value.trim(), target);
      if (!nested) continue;
      const match = inspect(nested, depth + 1);
      if (match) return match;
    }
  }
  return inspect(url, 0);
}

export function blockPopup(
  level: Level,
  activated: boolean,
  explicit: boolean,
  external: boolean,
  allowed: boolean,
) {
  if (allowed || explicit) return false;
  if (!activated) return true;
  return external && level !== "soft";
}
