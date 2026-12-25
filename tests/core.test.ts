import { it, expect } from "vitest";
import { compile, due, selectorsFor, validate } from "../core/filters";
import { blockPopup, popupDestination } from "../core/intent";
import { checkConfig, defaults, siteFor } from "../core/model";
import { suggestions } from "../core/learning";
import { advertEnd } from "../core/video";
const list = compile([
  `||ads.test^
||cdn.test^$third-party
##.banner
site.test#@#.banner
site.test##.promo
||my.test^$rewrite=abc
||news.test^$popup`,
]);
it("keeps source restrictions and skips unsupported actions", () => {
  expect(list.domains).toEqual(["ads.test"]);
  expect(list.third).toEqual(["cdn.test"]);
  expect(list.popup).toEqual(["news.test"]);
});
it("respects inherited cosmetic exceptions", () => {
  expect(selectorsFor(list, "www.site.test")).toContain(".promo");
  expect(selectorsFor(list, "www.site.test")).not.toContain(".banner");
  expect(selectorsFor(list, "othersite.test")).toContain(".banner");
});
it("rejects partial or wrong subscriptions", () => {
  expect(() =>
    validate("[Adblock Plus 2.0]\n! Version: 202612240202", "EasyList"),
  ).toThrow();
});
it("refreshes daily including missed wakeups", () => {
  expect(due(1, 86400000)).toBe(false);
  expect(due(1, 86400001)).toBe(true);
  expect(due(0, 100)).toBe(true);
});
it("separates explicit links, unsolicited popups and button hijacks", () => {
  expect(blockPopup("strict", true, true, true, false)).toBe(false);
  expect(blockPopup("smart", true, false, true, false)).toBe(true);
  expect(blockPopup("soft", true, false, true, false)).toBe(false);
  expect(blockPopup("soft", false, false, true, false)).toBe(true);
  expect(blockPopup("smart", true, false, true, true)).toBe(false);
});

it("匹配广告中转的真实主机，保留普通分享、搜索、登录及放行目标", () => {
  const domains = new Set(["promo.test"]);
  const detect = (path: string, allow: string[] = []) =>
    popupDestination(
      new URL(path, "https://site.test"),
      "site.test",
      domains,
      allow,
    );
  expect(detect("/go?x=//cdn.promo.test./offer")).toBe("cdn.promo.test");
  expect(detect("/entry?destination=https%253A%252F%252Fpromo.test")).toBe(
    "promo.test",
  );
  expect(detect("/pop?url=%E0%A4%A&to=/pass?next=https://promo.test")).toBe(
    "promo.test",
  );
  expect(
    detect("/out?target=https://promo.test", ["promo.test"]),
  ).toBeUndefined();
  expect(detect("/out?target=https://promo.test.example.org")).toBeUndefined();
  expect(detect("/share?url=https://promo.test")).toBeUndefined();
  expect(detect("/search?q=https://promo.test")).toBeUndefined();
  expect(
    detect("/oauth/authorize?redirect_uri=https://account.test"),
  ).toBeUndefined();
  expect(detect("/login?next=%E0%A4%A")).toBeUndefined();
});

it("路径、来源限制、例外与资源类型必须同时生效", () => {
  const lib = compile([
    "/slot/*/load^$script,image,third-party,domain=portal.test|~news.portal.test",
    "@@||cdn.test/slot/*$~third-party,xmlhttprequest",
    "||player.test/preroll^$media,subdocument",
    "||bad.test/path$script,unsupported",
    "/example/$unsupported",
    "||cdn.test^$~image",
    "/slot/*/load^$script,image,third-party,domain=portal.test|~news.portal.test",
  ]);
  expect(lib.requests).toEqual([
    {
      allow: false,
      condition: {
        urlFilter: "/slot/*/load^",
        resourceTypes: ["script", "image"],
        domainType: "thirdParty",
        initiatorDomains: ["portal.test"],
        excludedInitiatorDomains: ["news.portal.test"],
      },
    },
    {
      allow: true,
      condition: {
        urlFilter: "||cdn.test/slot/*",
        resourceTypes: ["xmlhttprequest"],
        domainType: "firstParty",
      },
    },
    {
      allow: false,
      condition: {
        urlFilter: "||player.test/preroll^",
        resourceTypes: ["media", "sub_frame"],
      },
    },
    {
      allow: false,
      condition: {
        urlFilter: "||cdn.test^",
        excludedResourceTypes: ["main_frame", "image"],
      },
    },
  ]);
});
it("通用隐藏例外继承至子域，保留网站的结构选择器", () => {
  const lib = compile([
    "##.item",
    "@@||portal.test^$generichide",
    "portal.test##.item:has(> .paid)",
    "@@$generichide,domain=second.test",
    "||skip.test^$script",
    "||skip.test^$script,badfilter",
  ]);
  expect(lib.requests).toHaveLength(0);
  expect(selectorsFor(lib, "a.portal.test")).not.toContain(".item");
  expect(selectorsFor(lib, "second.test")).not.toContain(".item");
  expect(selectorsFor(lib, "portal.test")).toContain(".item:has(> .paid)");
  expect(selectorsFor(lib, "else.test")).toContain(".item");
});
it("旧备份继承广告等级，本站设置独立于跳转等级", () => {
  const legacy = JSON.parse(JSON.stringify(defaults));
  delete legacy.adLevel;
  legacy.sites = { "one.test": { level: "strict" } };
  const config = checkConfig(legacy);
  expect(siteFor(config, "one.test").adLevel).toBe("smart");
  config.adLevel = "soft";
  expect(siteFor(config, "one.test").adLevel).toBe("soft");
  config.sites["one.test"]!.adLevel = "strict";
  expect(siteFor(config, "one.test").adLevel).toBe("strict");
  expect(() => checkConfig({ ...config, adLevel: "unknown" } as any)).toThrow();
});

it("跨站建议按不同站点计数，尊重删除、停用和拒绝", () => {
  const config = structuredClone(defaults);
  const rule = {
    id: "1",
    label: "推广",
    kind: "hide" as const,
    enabled: true,
    data: { pattern: "aside|a|fixed|offers.test|promo" },
  };
  for (const name of ["a", "b", "c"])
    config.sites[name + ".test"] = { rules: [rule, rule] };
  expect(suggestions(config)).toHaveLength(1);
  config.sites["b.test"]!.rules = [{ ...rule, enabled: false }];
  expect(suggestions(config)).toHaveLength(0);
  config.sites["b.test"]!.rules = [rule];
  config.dismissed = [rule.data.pattern];
  expect(suggestions(config)).toHaveLength(0);
});
it("只接受明确标注且在当前播放时间内的有限广告区间", () => {
  expect(advertEnd("Advertisement", 10, 20, 14, 60)).toBe(20);
  expect(advertEnd("广告", 10, 20, 9, 60)).toBeUndefined();
  expect(advertEnd("广告的历史", 10, 20, 14, 60)).toBeUndefined();
  expect(advertEnd("ad", 10, 90, 14, 60)).toBeUndefined();
});
