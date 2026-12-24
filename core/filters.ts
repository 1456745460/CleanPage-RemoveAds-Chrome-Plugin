import { parseRequest, type RequestRule } from "./network-filter";
import { validHost } from "./model";
export const feeds = [
  {
    title: "EasyList",
    file: "easylist",
    url: "https://easylist.to/easylist/easylist.txt",
  },
  {
    title: "EasyList China",
    file: "china",
    url: "https://easylist-downloads.adblockplus.org/easylistchina.txt",
  },
];
export const extras = [
  {
    file: "base",
    title: "AdGuard Base filter",
    url: "https://filters.adtidy.org/extension/chromium/filters/2.txt",
  },
  {
    file: "chinese",
    title: "AdGuard Chinese filter",
    url: "https://filters.adtidy.org/extension/chromium/filters/224.txt",
  },
  {
    file: "annoyance",
    title: "Fanboy's Annoyance List",
    url: "https://secure.fanboy.co.nz/fanboy-annoyance.txt",
  },
];
export function due(last: number, now = Date.now()) {
  return !last || now - last >= 86400000 || now < last;
}
export function validate(text: string, title: string) {
  if (title.startsWith("AdGuard ")) {
    const updated = text.match(/^! TimeUpdated: ([-0-9T:+]+)$/m)?.[1];
    if (
      !updated ||
      !text.split(/\r?\n/, 12).includes("! Title: " + title) ||
      text.length > 18000000 ||
      text.split("\n").length < (title.includes("Base") ? 75000 : 10000) ||
      !Number.isFinite(Date.parse(updated))
    )
      throw Error(title + " 数据不完整");
    return new Date(updated).toISOString().replace(/\D/g, "").slice(0, 12);
  }
  const version = text.match(/^! Version: (\d{12})\s*$/m)?.[1];
  if (
    !text.startsWith("[Adblock Plus") ||
    !text.split(/\r?\n/, 10).includes("! Title: " + title) ||
    !version ||
    text.length > 12_000_000 ||
    text.split("\n").length < (title === "EasyList" ? 50000 : 10000)
  )
    throw Error(title + " 数据不完整");
  return version;
}
type Cosmetics = { hide: string[]; keep: string[] };
export type Library = {
  domains: string[];
  third: string[];
  popup: string[];
  exceptions: string[];
  cosmetics: Record<string, Cosmetics>;
  requests: RequestRule[];
  genericExceptions: string[];
};
export function compile(lists: string[]): Library {
  const groups = {
    domains: new Set<string>(),
    third: new Set<string>(),
    popup: new Set<string>(),
    exceptions: new Set<string>(),
  };
  const cosmetics: Record<string, Cosmetics> = Object.create(null);
  const requests: RequestRule[] = [];
  const genericExceptions = new Set<string>();
  const lines = new Set(lists.flatMap((list) => list.split(/\r?\n/)));
  for (const line of lines)
    if (
      !line.includes("#") &&
      (line.endsWith(",badfilter") || line.endsWith("$badfilter"))
    ) {
      lines.delete(line.slice(0, -10));
      lines.delete(line);
    }
  for (const line of lines) {
    if (!line || line.startsWith("!") || line.startsWith("[")) continue;
    const generic = line.match(/^@@\|\|([\w.-]+)\^\$generichide$/);
    if (generic) {
      genericExceptions.add(generic[1]!);
      continue;
    }
    const scoped = line.match(/^@@\$generichide,domain=([\w.|-]+)$/);
    if (scoped) {
      for (const host of scoped[1]!.split("|"))
        if (validHost(host)) genericExceptions.add(host);
      continue;
    }
    const match = line.match(
      /^(@@)?\|\|([\w.-]+)\^(?:\$(third-party|popup))?$/,
    );
    if (match && !(match[1] && match[3])) {
      const [, exception, host = "", option] = match;
      if (!validHost(host) || !host.includes(".")) continue;
      const key = exception
        ? "exceptions"
        : option === "third-party"
          ? "third"
          : option === "popup"
            ? "popup"
            : "domains";
      groups[key].add(host);
      continue;
    }
    const rule = line.match(/^([a-z0-9.,~-]*)(#@?#)(.+)$/i);
    if (!rule) {
      if (!line.includes("#")) {
        const parsed = parseRequest(line);
        if (parsed) requests.push(parsed);
      }
      continue;
    }
    const [, scope = "", marker, selector = ""] = rule;
    if (
      selector.length > 450 ||
      /[{};]|:style\(|:matches-css|:contains\(|:xpath\(|^\+js/.test(selector)
    )
      continue;
    const hosts = scope.split(",");
    if (hosts.every((h) => h.startsWith("~"))) hosts.push("");
    for (const domain of hosts) {
      const exclude = domain.startsWith("~");
      const host = exclude ? domain.slice(1) : domain;
      const bucket = (cosmetics[host] ??= { hide: [], keep: [] });
      bucket[(marker === "##") !== exclude ? "hide" : "keep"].push(selector);
    }
  }
  return {
    cosmetics,
    requests,
    genericExceptions: [...genericExceptions],
    domains: [...groups.domains],
    third: [...groups.third],
    popup: [...groups.popup],
    exceptions: [...groups.exceptions],
  };
}
export function genericDisabled(lib: Library, host: string) {
  return lib.genericExceptions.some(
    (domain) => host === domain || host.endsWith("." + domain),
  );
}
export function selectorsFor(lib: Library, host: string) {
  const hide = new Set([
    "ins.adsbygoogle",
    '[id^="google_ads_iframe_"]',
    "[data-ad-slot][data-ad-client]",
    "[data-ad-slot][data-ad-format]",
    "[data-ad-unit][data-ad-size]",
    "[data-ssp-position][data-ssp-role]",
    "[data-ssp-position][data-ssp-slot-key]",
    'a[href][class~="adsClick" i]',
    'a[href][class~="adClick" i]',
    'a[href]:is([aria-label="广告消息"],[aria-label="廣告訊息"])',
    ':is(div,aside,section):has(> a[href]):has(> button:is([aria-label="关闭广告"],[aria-label="關閉廣告"],[aria-label="Close ad" i]))',
    ".ad-banner",
    ".advertisement",
    ".ts-im-video-wrapper:has(> video.ts-im-video):has(> .ts-im-ad-link)",
    '[aria-label="广告"]',
  ]);
  const genericOff = genericDisabled(lib, host);
  if (genericOff) hide.clear();
  const keep = new Set<string>();
  const parts = host.split(".");
  for (let i = 0; i <= parts.length; i++) {
    const key = parts.slice(i).join(".");
    if ((!key && genericOff) || !Object.hasOwn(lib.cosmetics, key)) continue;
    const bucket = lib.cosmetics[key]!;
    bucket.hide.forEach((s) => hide.add(s));
    bucket.keep.forEach((s) => keep.add(s));
  }
  keep.forEach((s) => hide.delete(s));
  return [...hide];
}
