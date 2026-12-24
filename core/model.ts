export type Level = "soft" | "smart" | "strict";
export interface Rule {
  id: string;
  label: string;
  kind: "keep" | "hide" | "source" | "exact";
  enabled: boolean;
  data: Record<string, string>;
}
export const adLevels = { soft: "温和", smart: "智能", strict: "强力" };
export const optionalFeeds = ["base", "chinese", "annoyance"];
export interface Site {
  adLevel: Level;
  enabled: boolean;
  noNewTabs: boolean;
  level: Level;
  ball: boolean;
  allow: string[];
  rules: Rule[];
}
export interface Config {
  adLevel: Level;
  video: boolean;
  learning: boolean;
  visual: boolean;
  extraFeeds: string[];
  approved: string[];
  dismissed: string[];
  feedback: Record<string, number>;
  sites: Record<string, Partial<Site>>;
  level: Level;
  ball: boolean;
  ballOpacity: number;
  theme: "auto" | "light" | "dark";
  network: boolean;
  cosmetic: boolean;
  navigation: boolean;
  logging: boolean;
}
function filterDefaults() {
  return {
    adLevel: "smart" as const,
    video: true,
    learning: true,
    visual: false,
    extraFeeds: [],
    approved: [],
    dismissed: [],
    feedback: {},
  };
}
export const defaults: Config = {
  sites: {},
  ...filterDefaults(),
  level: "smart",
  ball: false,
  ballOpacity: 0.45,
  theme: "auto",
  network: true,
  cosmetic: true,
  navigation: true,
  logging: true,
};
export const lockedByDefault = ["missav.ws", "www.missav.ws"];
export function siteFor(config: Config, host: string): Site {
  return {
    enabled: true,
    noNewTabs: lockedByDefault.includes(host),
    level: config.level,
    adLevel: config.adLevel,
    ball: config.ball,
    allow: [],
    rules: [],
    ...config.sites[host],
  };
}
export type LogEntry = {
  time: number;
  host: string;
  tab: number;
  kind: "element" | "navigation" | "network";
  reason: string;
  count: number;
  url?: string;
};
export type Status = {
  updated: number;
  versions: string[];
  requests?: number;
  extras?: string[];
  skipped?: number;
  domains: number;
  selectors: number;
  error?: string;
  attempt?: number;
};
export const levels = { soft: "温和", smart: "智能", strict: "强硬" };
export const validHost = (host: string) =>
  typeof host === "string" &&
  /^[a-z0-9][a-z0-9.-]*$/i.test(host) &&
  !host.includes("..");
export function checkConfig(config: Config) {
  if (!config) throw Error("配置格式无效");
  // 补齐 1.0.x 本地数据及旧备份新增的字段。
  config = Object.assign(filterDefaults(), config);
  for (const list of [config.extraFeeds, config.approved, config.dismissed])
    if (
      !Array.isArray(list) ||
      !list.every((key) => typeof key === "string" && key.length <= 320)
    )
      throw Error("规则列表无效");
  if (
    !config.extraFeeds.every((key) => optionalFeeds.includes(key)) ||
    !config.feedback ||
    typeof config.feedback !== "object" ||
    Array.isArray(config.feedback) ||
    Object.values(config.feedback).some(
      (n) => !Number.isInteger(n) || n < 0 || n > 10,
    )
  )
    throw Error("配置格式无效");
  if (
    !Object.hasOwn(adLevels, config.adLevel) ||
    !Object.hasOwn(levels, config.level) ||
    !["auto", "light", "dark"].includes(config.theme) ||
    typeof config.ballOpacity !== "number" ||
    config.ballOpacity < 0.1 ||
    config.ballOpacity > 1 ||
    !config.sites ||
    Array.isArray(config.sites) ||
    typeof config.sites !== "object"
  )
    throw Error("配置格式无效");
  for (const key of [
    "video",
    "learning",
    "visual",
    "network",
    "cosmetic",
    "navigation",
    "ball",
    "logging",
  ] as const)
    if (typeof config[key] !== "boolean") throw Error("开关设置无效");
  for (const host of Object.keys(config.sites)) {
    const site = siteFor(config, host);
    if (
      !validHost(host) ||
      !Object.hasOwn(adLevels, site.adLevel) ||
      !Object.hasOwn(levels, site.level) ||
      typeof site.enabled !== "boolean" ||
      typeof site.noNewTabs !== "boolean" ||
      typeof site.ball !== "boolean" ||
      !Array.isArray(site.allow) ||
      !site.allow.every(validHost) ||
      !Array.isArray(site.rules)
    )
      throw Error("网站配置无效");
    for (const rule of site.rules) {
      if (
        typeof rule.id !== "string" ||
        typeof rule.label !== "string" ||
        typeof rule.enabled !== "boolean" ||
        !["keep", "hide", "source", "exact"].includes(rule.kind) ||
        !rule.data ||
        typeof rule.data !== "object" ||
        Object.values(rule.data).some((v) => typeof v !== "string") ||
        (rule.kind === "source" && !validHost(rule.data.host ?? ""))
      )
        throw Error("无效的元素规则");
    }
  }
  return config;
}
