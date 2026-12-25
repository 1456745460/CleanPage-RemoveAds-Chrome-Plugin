import { openDB } from "idb";
import { challengeTiming } from "./cloudflare";
import { noTabsTiming } from "./intent";
import { compile, feeds, extras, validate, type Library } from "./filters";
import {
  defaults,
  checkConfig,
  lockedByDefault,
  siteFor,
  type Config,
  type Status,
} from "./model";

// Keep the origin and normal page capabilities, but omit allow-popups.
// The browser applies this restriction before any script or iframe can open a tab.
const blockRequestStart = 100000;
export const allowRequestStart = 200000;
export const sandboxRuleStart = 1000000;
const sandbox = [
  "sandbox",
  "allow-scripts",
  "allow-same-origin",
  "allow-forms",
  "allow-downloads",
  "allow-modals",
  "allow-pointer-lock",
  "allow-presentation",
  "allow-orientation-lock",
  "allow-top-navigation",
  "allow-storage-access-by-user-activation",
].join(" ");

const db = openDB("cleanpage", 1, {
  upgrade(db) {
    db.createObjectStore("library");
  },
});
export type Snapshot = { library: Library; status: Status };
async function loadFeeds(
  remote: boolean,
  selected: string[] = [],
): Promise<Snapshot> {
  const optional = extras.filter((f) => selected.includes(f.file));
  const active = [...feeds, ...optional];
  const lists = await Promise.all(
    active.map(async (feed) => {
      const url = remote
        ? feed.url
        : chrome.runtime.getURL("feeds/" + feed.file + ".txt.gz");
      const response = await fetch(url, {
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok || !response.body)
        throw Error(feed.title + " HTTP " + response.status);
      if (remote) return response.text();
      return new Response(
        response.body.pipeThrough(new DecompressionStream("gzip")),
      ).text();
    }),
  );
  const versions = lists.map((text, i) => validate(text, active[i]!.title));
  const library = compile(lists);
  const domains =
    library.domains.length + library.third.length + library.popup.length;
  const selectors = Object.values(library.cosmetics).reduce(
    (sum, group) => sum + group.hide.length,
    0,
  );
  if (domains < 30000 || selectors < 10000) throw Error("有效规则数量异常");
  return {
    library,
    status: {
      updated: remote ? Date.now() : 0,
      versions,
      domains,
      selectors,
      requests: library.requests.length,
      extras: optional.map((f) => f.file),
    },
  };
}
export function networkRules(lib: Library, config: Config) {
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  function append(
    domains: string[],
    condition: chrome.declarativeNetRequest.RuleCondition,
    priority = 1,
    action: "block" | "allow" = "block",
  ) {
    for (let start = 0; start < domains.length; start += 1000)
      rules.push({
        id: rules.length + 1,
        priority,
        action: { type: action },
        condition: {
          ...condition,
          requestDomains: domains.slice(start, start + 1000),
        },
      });
  }
  const frames: chrome.declarativeNetRequest.RuleCondition = {
    resourceTypes: ["main_frame"],
  };
  // Chrome 128 起支持响应头条件。旧版会忽略未知条件，不能下发无条件标记。
  const supportsHeaders =
    Number(navigator.userAgent.match(/Chrome\/(\d+)/)?.[1]) >= 128;
  const challenge = [{ header: "cf-mitigated", values: ["challenge"] }];
  if (supportsHeaders) {
    // document_start 时 DOM 还未创建，通过导航计时把本次响应的验证标记传给脚本。
    rules.push({
      id: sandboxRuleStart,
      priority: 20,
      condition: {
        resourceTypes: ["main_frame", "sub_frame"],
        responseHeaders: challenge,
      },
      action: {
        type: "modifyHeaders",
        responseHeaders: [
          {
            header: "server-timing",
            operation: "append",
            value: challengeTiming,
          },
        ],
      },
    });
  }
  if (config.network) {
    append(lib.domains, {});
    append(lib.third, { domainType: "thirdParty" });
    // SDK 会轮换域名和 IP。只匹配路径，避免误拦查询参数中引用的地址。
    rules.push({
      id: rules.length + 1,
      priority: 1,
      action: { type: "block" },
      condition: {
        domainType: "thirdParty",
        resourceTypes: ["xmlhttprequest"],
        regexFilter:
          "^https?://[^/?#]+/([^?#]*/)?sdk/ads?/(request|available)([/?]|$)",
      },
    });
    append(lib.exceptions, {}, 2, "allow");
  }
  if (config.navigation) {
    append([...lib.popup, ...lib.domains], {
      ...frames,
      domainType: "thirdParty",
    });
    const hosts = new Set([...lockedByDefault, ...Object.keys(config.sites)]);
    let id = sandboxRuleStart + 1;
    for (const host of hosts) {
      const site = siteFor(config, host);
      if (!site.enabled || !site.noNewTabs) continue;
      rules.push({
        id: id++,
        priority: 20,
        condition: {
          ...frames,
          ...(supportsHeaders && { excludedResponseHeaders: challenge }),
          regexFilter:
            "^https?://" + host.replaceAll(".", "[.]") + "[.]?(:[0-9]+)?/",
        },
        action: {
          type: "modifyHeaders",
          responseHeaders: [
            {
              header: "content-security-policy",
              operation: "append",
              value: sandbox,
            },
            // 与沙箱同时生效，让 document_start 在后台响应之前即可识别限制。
            {
              header: "server-timing",
              operation: "append",
              value: noTabsTiming,
            },
          ],
        },
      });
    }
  }
  for (const host of Object.keys(config.sites)) {
    const site = siteFor(config, host);
    if (!site.enabled) {
      rules.push({
        id: rules.length + 1,
        priority: 10,
        action: { type: "allowAllRequests" },
        condition: { ...frames, requestDomains: [host] },
      });
      rules.push({
        id: rules.length + 1,
        priority: 10,
        action: { type: "allow" },
        condition: { initiatorDomains: [host] },
      });
      rules.push({
        id: rules.length + 1,
        priority: 10,
        action: { type: "allow" },
        condition: { ...frames, initiatorDomains: [host] },
      });
      continue;
    }
    append(site.allow, { ...frames, initiatorDomains: [host] }, 5, "allow");
    append(
      site.rules
        .filter((r) => r.enabled && r.kind === "source")
        .map((r) => r.data.host!),
      { initiatorDomains: [host] },
      4,
    );
  }
  if (config.network) {
    if (config.video)
      rules.push({
        id: rules.length + 1,
        priority: 1,
        action: { type: "block" },
        condition: {
          domainType: "thirdParty",
          resourceTypes: ["media", "xmlhttprequest"],
          regexFilter:
            "^https?://[^/?#]+/([^?#]*/)?(video-ads|vast-ads|ad-breaks|preroll-ads)/[^?#]+[.](mp4|webm|m3u8|mpd)([?]|$)",
        },
      });
    // 用户设置和例外先占用配额，余量分配给订阅中的拦截条件。
    let allowId = allowRequestStart,
      blockId = blockRequestStart;
    for (const allow of [true, false])
      for (const rule of lib.requests) {
        if (rule.allow !== allow) continue;
        if (
          rules.length >=
          chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES
        ) {
          if (allow) throw Error("放行规则超过 Chrome 配额");
          return rules;
        }
        rules.push({
          id: allow ? allowId++ : blockId++,
          priority: allow ? 2 : 1,
          action: { type: allow ? "allow" : "block" },
          condition: rule.condition,
        });
      }
  }
  return rules;
}
// Only source rules, site exceptions and global network controls affect DNR.
function networkSettings(config: Config) {
  const sites = Object.entries(config.sites).flatMap(([host, site]) => {
    const sources =
      site.rules
        ?.filter((rule) => rule.kind === "source" && rule.enabled)
        .map((rule) => rule.data.host) ?? [];
    if (
      site.noNewTabs === undefined &&
      site.enabled !== false &&
      !site.allow?.length &&
      !sources.length
    )
      return [];
    return [[host, site.enabled, site.noNewTabs, site.allow, sources]];
  });
  return JSON.stringify([
    config.network,
    config.navigation,
    config.video,
    sites,
  ]);
}
async function install(snapshot: Snapshot, config: Config) {
  const dnr = chrome.declarativeNetRequest;
  const addRules = networkRules(snapshot.library, config);
  const removeRuleIds = (await dnr.getDynamicRules()).map((r) => r.id);
  await dnr.updateDynamicRules({ removeRuleIds, addRules });
  snapshot.status.skipped = config.network
    ? snapshot.library.requests.length -
      addRules.filter(
        (r) => r.id >= blockRequestStart && r.id < sandboxRuleStart,
      ).length
    : 0;
  await dnr.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
}
export async function initialize() {
  const storage = await db;
  const cached: Snapshot | undefined = await storage.get("library", "active");
  const current = cached?.library.requests ? cached : undefined;
  const snapshot = current ?? (await loadFeeds(false));
  const version = chrome.runtime.getManifest().version + ":" + noTabsTiming;
  const {
    config: saved = defaults,
    pending,
    rulesVersion,
  } = await chrome.storage.local.get(["config", "pending", "rulesVersion"]);
  const config = checkConfig({
    ...(saved as Config),
    extraFeeds: snapshot.status.extras ?? [],
  });
  if (
    !current ||
    rulesVersion !== version ||
    pending ||
    !(await chrome.declarativeNetRequest.getDynamicRules()).length
  ) {
    await install(snapshot, config);
    if (!current) await storage.put("library", snapshot, "active");
    await chrome.storage.local.set({ rulesVersion: version });
    await chrome.storage.local.remove("pending");
  }
  return { snapshot, config };
}
export type State = Awaited<ReturnType<typeof initialize>>;
export async function update(state: State, next: Snapshot, config: Config) {
  const previous = state.snapshot;
  if (
    previous === next &&
    networkSettings(state.config) === networkSettings(config)
  ) {
    await chrome.storage.local.set({ config });
    state.config = config;
    return;
  }
  await chrome.storage.local.set({ pending: true });
  try {
    await install(next, config);
    if (next !== previous) await (await db).put("library", next, "active");
    if (config !== state.config) await chrome.storage.local.set({ config });
    state.snapshot = next;
    state.config = config;
  } catch (error) {
    if (next !== previous) await (await db).put("library", previous, "active");
    await install(previous, state.config);
    throw error;
  }
  await chrome.storage.local.remove("pending");
}
export async function download(selected: string[]) {
  return loadFeeds(true, selected);
}
