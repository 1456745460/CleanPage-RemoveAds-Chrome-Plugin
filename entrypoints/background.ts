import {
  initialize,
  download,
  update,
  allowRequestStart,
} from "../core/subscription";
import { due, selectorsFor, genericDisabled } from "../core/filters";
import {
  checkConfig,
  siteFor,
  validHost,
  type Config,
  type Site,
  type LogEntry,
} from "../core/model";

const menu = {
  hide: "智能屏蔽此元素",
  similar: "屏蔽同类元素",
  source: "屏蔽此资源来源",
  temp: "临时隐藏",
  pick: "选择元素",
  review: "查看已屏蔽元素",
  undo: "撤销上次屏蔽",
  strict: "本站切换强硬模式",
  pause: "暂停或恢复本站防护",
};
function hostname(url?: string) {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "";
  }
}
function send(tab: number, action: string) {
  return chrome.tabs.sendMessage(tab, { action }).catch(() => undefined);
}
function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(fn: () => Promise<T>) {
    const task = tail.then(fn);
    tail = task.catch(() => undefined);
    return task;
  };
}
export default defineBackground(() => {
  const ready = initialize();
  const change = serial(),
    record = serial();
  const dnr = chrome.declarativeNetRequest;
  async function temporaryHost(tab: number) {
    if (!tab || tab < 0) return;
    const [rule] = await dnr.getSessionRules({ ruleIds: [tab] });
    return rule?.condition.requestDomains?.[0];
  }
  async function release(tab: number, host?: string) {
    const current = await temporaryHost(tab);
    if (current && current !== host)
      await dnr.updateSessionRules({ removeRuleIds: [tab] });
  }
  const alarm = "daily-subscriptions";
  let running: Promise<void> | undefined;
  async function refresh(host?: string) {
    for (const tab of await chrome.tabs.query({
      url: ["http://*/*", "https://*/*"],
    }))
      if (tab.id && (!host || host === hostname(tab.url)))
        void send(tab.id, "refresh");
  }
  async function reschedule(updated: number) {
    await chrome.storage.local.remove("failure");
    await chrome.alarms.create(alarm, {
      when: updated + 86400000,
      periodInMinutes: 60,
    });
  }
  async function synchronize(force = false) {
    if (running) return running;
    const state = await ready;
    if (running) return running;
    const { failure } = (await chrome.storage.local.get("failure")) as {
      failure?: { attempt: number };
    };
    const retryPending =
      failure && Date.now() - failure.attempt < 55 * 60 * 1000;
    if (!force && (!due(state.snapshot.status.updated) || retryPending)) return;
    if (running) return running;
    const original = state.snapshot;
    running = (async () => {
      try {
        const next = await download(state.config.extraFeeds);
        await change(async () => {
          // 用户改选了订阅，过期下载不能覆盖新快照或它的状态。
          if (original !== state.snapshot) return;
          const prev = original.status;
          if (
            next.status.versions.some((v, i) => v < prev.versions[i]!) ||
            next.status.domains < prev.domains * 0.75 ||
            next.status.selectors < prev.selectors * 0.75
          )
            throw Error("订阅版本回退或规则大幅减少");
          await update(state, next, state.config);
          await reschedule(next.status.updated);
          await refresh();
        });
      } catch (error) {
        await change(async () => {
          if (original === state.snapshot)
            await chrome.storage.local.set({
              failure: { attempt: Date.now(), error: String(error) },
            });
        });
      } finally {
        running = undefined;
      }
    })();
    return running;
  }
  async function schedule() {
    if (!(await chrome.alarms.get(alarm))) {
      const { snapshot } = await ready;
      const when = due(snapshot.status.updated)
        ? Date.now() + 3600000
        : snapshot.status.updated + 86400000;
      await chrome.alarms.create(alarm, { when, periodInMinutes: 60 });
    }
    await synchronize();
  }
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === alarm) void synchronize();
  });
  chrome.runtime.onStartup.addListener(schedule);
  chrome.runtime.onInstalled.addListener(async () => {
    await chrome.contextMenus.removeAll();
    for (const [id, title] of Object.entries(menu))
      chrome.contextMenus.create({
        id,
        title,
        contexts: ["all"],
        documentUrlPatterns: ["http://*/*", "https://*/*"],
      });
    await schedule();
  });
  async function modify(
    host: string,
    transform: (config: Config, site: Site) => Config,
  ) {
    await change(async () => {
      const state = await ready;
      const copy = structuredClone(state.config);
      const next = checkConfig(transform(copy, siteFor(copy, host)));
      const changed = state.config.extraFeeds.join() !== next.extraFeeds.join();
      const snapshot = changed
        ? await download(next.extraFeeds)
        : state.snapshot;
      if (changed) next.extraFeeds = snapshot.status.extras!;
      await update(state, snapshot, next);
      if (changed) await reschedule(snapshot.status.updated);
    });
    await refresh(host);
  }
  function patch(host: string, fn: (site: Site) => Partial<Site>) {
    if (!validHost(host)) throw Error("请切换到普通网页");
    return modify(host, (config, site) => {
      config.sites[host] = { ...config.sites[host], ...fn(site) };
      return config;
    });
  }
  chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => {
    if (!tab?.id) return;
    const host = hostname(tab.url);
    if (menuItemId === "strict")
      void patch(host, (site) => ({
        level: site.level === "strict" ? "smart" : "strict",
      }));
    else if (menuItemId === "pause")
      void patch(host, (site) => ({ enabled: !site.enabled }));
    else void send(tab.id, String(menuItemId));
  });
  chrome.commands.onCommand.addListener(async (action) => {
    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    if (tab?.id) void send(tab.id, action);
  });
  function log(entry: LogEntry) {
    return record(async () => {
      const { config } = await ready;
      if (!config.logging) return;
      const { logs = [] } = (await chrome.storage.session.get("logs")) as {
        logs?: LogEntry[];
      };
      await chrome.storage.session.set({
        logs: [entry, ...logs.slice(0, 199)],
      });
    });
  }
  // Chrome 仅为解压加载的扩展提供逐条调试事件。
  chrome.declarativeNetRequest.onRuleMatchedDebug?.addListener(
    async ({ request, rule }) => {
      if (
        request.tabId < 0 ||
        rule.rulesetId !== "_dynamic" ||
        rule.ruleId >= allowRequestStart
      )
        return;
      const tab = await chrome.tabs.get(request.tabId).catch(() => undefined);
      if (!tab) return;
      const host = hostname(tab.url) || hostname(request.initiator);
      const { config, snapshot } = await ready;
      const site = siteFor(config, host);
      if (snapshot.library.exceptions.includes(hostname(request.url))) return;
      if (
        !site.enabled ||
        (request.type === "main_frame" &&
          site.allow.includes(hostname(request.url)))
      )
        return;
      void log({
        host,
        tab: request.tabId,
        time: Date.now(),
        kind: "network",
        reason: hostname(request.url) + " · 网络规则 " + rule.ruleId,
        count: 1,
      });
    },
  );
  chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
    if (frameId === 0 && tabId > 0)
      void change(() => release(tabId, hostname(url)));
    if (frameId === 0)
      void chrome.storage.session.set({ ["start" + tabId]: Date.now() });
  });
  chrome.tabs.onRemoved.addListener((id) => {
    void change(() => release(id));
    void chrome.storage.session.remove("start" + id);
  });
  let domainIndex:
    { library: object; blocked: Set<string>; allowed: Set<string> } | undefined;
  async function handle(msg: any, sender: chrome.runtime.MessageSender) {
    const internal = sender.url?.startsWith(chrome.runtime.getURL(""));
    const host = internal ? String(msg.host ?? "") : hostname(sender.tab?.url);
    const state = await ready;
    const { config, snapshot } = state;
    const site = siteFor(config, host);
    if (
      sender.tab?.id &&
      ["page", "policy"].includes(msg.type) &&
      (await temporaryHost(sender.tab.id)) === host
    )
      site.enabled = false;
    const frameHost = hostname(sender.url) || host;
    if (sender.frameId)
      site.rules = site.rules.filter((rule) => rule.kind === "source");
    switch (msg.type) {
      case "sources": {
        const library = snapshot.library;
        if (domainIndex?.library !== library)
          domainIndex = {
            library,
            blocked: new Set(library.domains),
            allowed: new Set(library.exceptions),
          };
        const { blocked, allowed } = domainIndex;
        return msg.hosts.map((host: string) => {
          if (!validHost(host)) return false;
          let matched = false;
          for (
            let current = host;
            current.includes(".");
            current = current.slice(current.indexOf(".") + 1)
          ) {
            if (allowed.has(current)) return false;
            if (blocked.has(current)) matched = true;
          }
          return matched;
        });
      }
      case "style":
        if (sender.tab?.id && sender.documentId)
          await chrome.scripting.insertCSS({
            target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
            origin: "USER",
            css: "[data-jingjie-hidden]{display:none!important}[data-jingjie-scroll]{overflow-y:auto!important}",
          });
        return;
      case "page":
        return {
          site,
          selectors:
            site.enabled && config.cosmetic
              ? selectorsFor(snapshot.library, frameHost)
              : [],
          generic:
            site.enabled &&
            config.cosmetic &&
            !genericDisabled(snapshot.library, frameHost),
          video: config.video,
          visual: config.visual,
          learning: config.learning,
          approved: config.learning ? config.approved : [],
          feedback: config.learning ? config.feedback : {},
          ballOpacity: config.ballOpacity,
        };
      case "policy":
        return {
          enabled: site.enabled && config.navigation,
          noNewTabs: site.noNewTabs,
          level: site.level,
          allow: site.allow,
          popupDomains: snapshot.library.popup,
        };
      case "log": {
        const url =
          typeof msg.url === "string" &&
          /^https?:\/\//i.test(msg.url) &&
          hostname(msg.url)
            ? msg.url.slice(0, 2048)
            : undefined;
        return log({
          time: Date.now(),
          host,
          tab: sender.tab?.id ?? -1,
          kind: msg.kind === "element" ? "element" : "navigation",
          reason: msg.reason,
          count: msg.count || 1,
          url,
        });
      }
      case "feedback": {
        const key = msg.pattern;
        if (
          !config.learning ||
          typeof key !== "string" ||
          key.length > 320 ||
          !key.includes("|")
        )
          return;
        return modify("", (current) => {
          current.feedback[key] = Math.min(
            10,
            (current.feedback[key] ?? 0) + 1,
          );
          current.feedback = Object.fromEntries(
            Object.entries(current.feedback).slice(-500),
          );
          return current;
        });
      }
      case "add":
        return patch(host, (s) => ({ rules: [...s.rules, msg.rule] }));
      case "remove":
        return patch(host, (s) => ({
          rules: s.rules.filter((r) => r.id !== msg.id),
        }));
      case "patch":
        return patch(host, () => msg.patch);
      case "options":
        return chrome.runtime.openOptionsPage();
    }
    if (!internal) throw Error("仅限扩展页面");
    switch (msg.type) {
      case "adLevel":
        if (!validHost(host)) throw Error("无效的网站");
        return modify(host, (current) => {
          const options = (current.sites[host] ??= {});
          if (msg.value === "") delete options.adLevel;
          else options.adLevel = msg.value;
          return current;
        });
      case "temporary": {
        const tab = await chrome.tabs.get(msg.tab);
        if (!tab.id || hostname(tab.url) !== host || !validHost(host))
          throw Error("当前标签页已切换");
        const id = tab.id;
        await change(() =>
          dnr.updateSessionRules({
            removeRuleIds: [id],
            addRules: msg.enabled
              ? [
                  {
                    id,
                    priority: 50,
                    action: { type: "allowAllRequests" },
                    condition: {
                      requestDomains: [host],
                      tabIds: [id],
                      resourceTypes: ["main_frame"],
                    },
                  },
                ]
              : [],
          }),
        );
        await send(id, "refresh");
        return;
      }
      case "state": {
        const key = "start" + msg.tab;
        const session = await chrome.storage.session.get(["logs", key]);
        const { failure } = await chrome.storage.local.get("failure");
        return {
          config,
          site,
          status: { ...snapshot.status, ...(failure as object) },
          logs: session.logs ?? [],
          start: session[key] ?? 0,
          running: !!running,
          temporary: (await temporaryHost(msg.tab)) === host,
        };
      }
      case "action":
        return chrome.tabs.sendMessage(msg.tab, { action: msg.action });
      case "sync":
        return synchronize(true);
      case "clear":
        return record(() => chrome.storage.session.remove("logs"));
      case "config":
        return modify("", (current) => ({ ...current, ...msg.patch }));
      case "reset":
        return modify(host, (current) => {
          delete current.sites[host];
          return current;
        });
    }
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    handle(msg, sender).then(
      (value) => respond(value ?? { ok: true }),
      (error) => respond({ error: String(error) }),
    );
    return true;
  });
  void schedule();
});
