import { chromium } from "playwright";
import { resolve } from "node:path";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { once } from "node:events";
let challengePending = true;
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (req.url === "/protected" && challengePending) {
    challengePending = false;
    res.writeHead(403, {
      "cf-mitigated": "challenge",
      "Content-Security-Policy": "object-src 'none'",
    });
    res.end(`<!doctype html><title>Just a moment...</title>
      <script>window.originalOpen = window.open</script>
      <body><div id="verification" class="ad-banner">验证是否为真人</div>
      <iframe srcdoc="<body>verification</body>"></iframe>`);
    return;
  }
  if (req.url === "/challenge-fallback") {
    res.writeHead(503);
    res.end('<body><div id="challenge-stage" class="ad-banner">验证中</div>');
    return;
  }
  if (req.url === "/forbidden") res.writeHead(403);
  if (req.url === "/early") {
    res.end(`<!doctype html><body>
      <a target="early" href="/next">早期脚本</a>
      <script>document.querySelector('a').click()</script>`);
    return;
  }
  if (req.url === "/player") {
    res.setHeader("Content-Security-Policy", "object-src 'none'");
    res.end(`<!doctype html><body>
      <a id="rotate" target="_blank" href="https://${Date.now()}.test/play" onclick="this.dataset.playing='yes'">播放</a>
      <button id="blank" onclick="const tab = window.open('/blank','_blank'); if(tab) tab.location='https://new-target.test'">播放</button>
      <button id="empty" onclick="const tab = window.open('about:blank','_blank'); if(tab) tab.location='https://second-target.test'">空白中转</button>
      <button id="relay" onclick="window.open('/go?key=https%3A%2F%2Fnew-host.test')">中转</button>
      <form action="/next" target="promo"><button>播放</button></form>
      <button id="submit" onclick="document.forms[0].submit()">直接提交</button>
      <iframe srcdoc='<a href="/next" target="_blank">播放</a>'></iframe>
      <button id="self" onclick="window.open('#here','_self')">本站</button>
      <a id="same" href="#playing">当前页</a>
    </body>`);
    return;
  }
  res.end(
    `<html><head></head><body><div class="ad-banner">广告</div><main>正文</main><aside><div id="sponsor_${Date.now()}"><a href="https://promo.test/1">推广位</a></div></aside><button onclick="window.open('https://popup.test/offer')">播放</button><a id="real" href="/next" target="_blank">帮助</a></body></html>`,
  );
}).listen(0, "127.0.0.1");
await once(server, "listening");
const path = resolve("dist/chrome-mv3");
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  executablePath: process.env.CHROME_BIN,
  args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
});
try {
  const worker =
    ctx.serviceWorkers()[0] ??
    (await ctx.waitForEvent("serviceworker", { timeout: 10000 }));
  const base = "chrome-extension://" + new URL(worker.url()).host;
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(e.message));
  page.setDefaultTimeout(8000);
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page
    .waitForSelector("[data-jingjie-hidden]", { state: "attached" })
    .catch(async (e) => {
      console.log(
        await worker.evaluate(async () => ({
          rules: (await chrome.declarativeNetRequest.getDynamicRules()).length,
          storage: await chrome.storage.local.get("failure"),
        })),
      );
      throw e;
    });
  assert(await page.locator(".ad-banner").isHidden());
  assert(await page.locator("main").isVisible());
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div class="advertisement">动态广告</div>',
    ),
  );
  await page.locator(".advertisement").waitFor({ state: "hidden" });
  const denied = page.waitForEvent("requestfailed", (r) =>
    r.url().includes("ad.doubleclick.net"),
  );
  await page.evaluate(() => {
    new Image().src = "https://ad.doubleclick.net/cleanpage-test.gif";
  });
  assert.match((await denied).failure().errorText, /BLOCKED_BY_CLIENT/);
  await page.click("button");
  assert.equal(
    ctx.pages().filter((p) => p.url().includes("popup.test")).length,
    0,
  );
  await page.evaluate(() => {
    const slot = document.createElement("div");
    slot.id = "late";
    slot.textContent = "异步";
    document.body.append(slot);
  });
  await page.evaluate(() =>
    document.getElementById("late").setAttribute("aria-label", "广告"),
  );
  await page.locator("#late").waitFor({ state: "hidden" });
  await page.evaluate(() =>
    document.getElementById("late").removeAttribute("aria-label"),
  );
  await page.locator("#late").waitFor({ state: "visible" });
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      "beforeend",
      `<button id="logIn" onclick="window.open('https://auth.test/login')">登录</button>`,
    ),
  );
  const login = page.waitForEvent("popup");
  await page.click("#logIn");
  await (await login).close();
  const synthetic = await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "https://ad.test/";
    a.target = "_blank";
    document.body.append(a);
    return a.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
  assert.equal(synthetic, false, "自动生成的跨站新标签页应拦截");
  // Count creation events: blocking a request or quickly closing the tab still fails.
  const created = [];
  const countPage = (tab) => created.push(tab);
  ctx.on("page", countPage);
  await page.evaluate(() => {
    const ad = "https://tsyndicate.com/api/v1/direct/test?6";
    const link = document.createElement("a");
    link.href = ad;
    link.target = "_blank";
    link.id = "player";
    link.innerHTML = "<span>播放</span>";
    link.addEventListener("click", () => {
      link.dataset.playing = "yes";
    });
    document.body.append(link);
    const script = document.createElement("button");
    script.id = "detached";
    script.textContent = "播放";
    script.onclick = () => {
      const detached = document.createElement("a");
      detached.href = ad;
      detached.target = "_blank";
      detached.click();
    };
    document.body.append(script);
    const rewritten = document.createElement("a");
    rewritten.id = "rewritten";
    rewritten.target = "_blank";
    rewritten.textContent = "播放视频";
    rewritten.href = "/watch";
    rewritten.onclick = () => {
      rewritten.href = "https://ads.tsyndicate.com/direct";
    };
    document.body.append(rewritten);
    const relay = document.createElement("button");
    relay.id = "relay";
    relay.textContent = "播放";
    relay.onclick = () => window.open("/pop?url=" + encodeURIComponent(ad));
    document.body.append(relay);
    const nested = document.createElement("a");
    nested.id = "nested";
    nested.target = "_blank";
    nested.textContent = "中转推荐";
    nested.href =
      "/go?to=" +
      encodeURIComponent(
        "/out?target=" + encodeURIComponent(encodeURIComponent(ad)),
      );
    document.body.append(nested);
    const frame = document.createElement("iframe");
    frame.srcdoc = '<a target="_blank" href="' + ad + '">播放</a>';
    document.body.append(frame);
  });
  await page.click("#player span");
  await page.click("#detached");
  await page.click("#rewritten");
  await page.click("#relay");
  await page.click("#nested");
  await page.frameLocator("iframe").locator("a").click();
  assert.equal(await page.getAttribute("#player", "data-playing"), "yes");
  const popup = page.waitForEvent("popup");
  await page.click("#real");
  const help = await popup;
  await help.waitForURL("**/next");
  ctx.off("page", countPage);
  assert.equal(created.length, 1, "仅正常帮助链接应创建标签页");
  assert.equal(created[0], help);
  console.log("直接、改写和多层中转广告创建 0 个标签页，正常链接创建 1 个");
  await help.close();
  const rules = await worker.evaluate(
    async () => (await chrome.declarativeNetRequest.getDynamicRules()).length,
  );
  assert(rules > 30);
  console.log("网络规则组", rules, "动态隐藏和正常外链通过");
  const options = await ctx.newPage();
  await options.goto(base + "/options.html");
  await options
    .getByText("规则订阅", { exact: true })
    .first()
    .click({ timeout: 4000 });
  const send = (msg) =>
    options.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const host = "127.0.0.1";
  const tab = await options.evaluate(
    async () => (await chrome.tabs.query({ url: "http://127.0.0.1/*" }))[0].id,
  );
  const state = () => send({ type: "state", tab, host });
  const blocksRequest = (url, type = "xmlhttprequest") =>
    worker.evaluate(
      async (request) => {
        const dnr = chrome.declarativeNetRequest;
        const { matchedRules } = await dnr.testMatchOutcome(request);
        return (await dnr.getDynamicRules()).some(
          (rule) =>
            rule.action.type === "block" &&
            matchedRules.some((match) => match.ruleId === rule.id),
        );
      },
      { url, type, initiator: page.url() },
    );
  const auction = "https://rotate.test/api/sdk/ad/request?slot=top";
  assert(await blocksRequest(auction), "拦截轮换域名的广告 SDK 请求");
  assert(await blocksRequest("https://192.0.2.1/sdk/ads/available"));
  assert.equal(await blocksRequest(auction, "main_frame"), false);
  assert.equal(await blocksRequest(page.url() + "sdk/ad/request"), false);
  assert.equal(await blocksRequest(auction, "image"), false);
  assert.equal(
    await blocksRequest("https://rotate.test/sdk/ad/requested"),
    false,
  );
  assert.equal(
    await blocksRequest("https://rotate.test/?next=/sdk/ad/request"),
    false,
  );
  await send({ type: "config", patch: { network: false } });
  assert.equal(await blocksRequest(auction), false);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section id="group" style="min-height:200px">
        <div data-ssp-position="8" data-ssp-role="hero">轮播图</div>
        <div data-ssp-position="9" data-ssp-slot-key="icons">图标区</div>
      </section>
      <section id="mixed">
        <span>正文</span><div data-ad-slot="1" data-ad-format="auto">推广</div>
        <a href="/go" class="adsClick">推广链接</a>
        <a href="/help" rel="nofollow" target="_blank">帮助</a>
      </section>
      <div id="reuse" data-ssp-position="1">内容卡片</div>
      <div id="unit" data-ad-unit="leaderboard">普通内容</div>`,
    );
  });
  const group = page.locator("#group");
  await group.waitFor({ state: "hidden" });
  assert(await page.locator("#mixed span").isVisible());
  assert(await page.locator("#mixed [data-ad-slot]").isHidden());
  assert(await page.locator("#mixed .adsClick").isHidden());
  assert(await page.locator('#mixed [href="/help"]').isVisible());
  for (const [selector, name, value] of [
    ["#reuse", "data-ssp-role", "inline"],
    ["#unit", "data-ad-size", "300x250"],
  ]) {
    const slot = page.locator(selector);
    assert(await slot.isVisible());
    await slot.evaluate(
      (el, [name, value]) => el.setAttribute(name, value),
      [name, value],
    );
    await slot.waitFor({ state: "hidden" });
    await slot.evaluate((el, name) => el.removeAttribute(name), name);
    await slot.waitFor({ state: "visible" });
  }
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<style>.pinned { position: fixed; bottom: 0; }</style>
      <aside class="pinned" id="install" aria-label="示例 App 下载">
        <a href="https://store.test/app" target="_blank">立即下载</a>
        <button aria-label="关闭">×</button>
      </aside>
      <div id="badge">
        <a href="https://store.test/app" target="_blank" title="APP下载">图标</a>
        <a href="https://store.test/app" target="_blank" title="应用下载">下载</a>
      </div>
      <div class="pinned" id="tools">
        <a href="https://store.test/app" target="_blank" title="下载 App">下载</a>
        <a href="/account">账户</a>
      </div>`,
    );
  });
  const install = page.locator("#install");
  const badge = page.locator("#badge");
  await install.waitFor({ state: "hidden" });
  assert(await badge.isVisible());
  assert(await page.locator("#tools").isVisible());
  await badge.evaluate((el) => el.classList.add("pinned"));
  await badge.waitFor({ state: "hidden" });
  await badge
    .locator("a")
    .last()
    .evaluate((el) => (el.href = "/help"));
  await badge.waitFor({ state: "visible" });
  await send({ type: "config", patch: { cosmetic: false } });
  await group.waitFor({ state: "visible" });
  assert(await install.isVisible());
  await send({ type: "config", patch: { cosmetic: true } });
  await group.waitFor({ state: "hidden" });
  assert(await install.isHidden());
  await page
    .locator("#install,#badge,#tools")
    .evaluateAll((nodes) => nodes.forEach((el) => el.remove()));
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div id="bubble" style="position:fixed;bottom:0;min-height:120px">
        <div><a href="https://rotate.test/offer">消息</a><button aria-label="关闭">×</button></div>
        <a href="https://rotate.test/offer" aria-label="广告消息">1</a>
      </div>`,
    );
  });
  const bubble = page.locator("#bubble");
  const closeBubble = bubble.locator("button");
  assert(await bubble.isVisible());
  for (const label of ["关闭广告", "關閉廣告", "Close ad"]) {
    await closeBubble.evaluate(
      (el, label) => el.setAttribute("aria-label", label),
      label,
    );
    await bubble.waitFor({ state: "hidden" });
    await closeBubble.evaluate((el) => el.setAttribute("aria-label", "关闭"));
    await bubble.waitFor({ state: "visible" });
  }
  await bubble.evaluate((el) => el.remove());
  console.log("广告接口、动态广告位、下载浮窗、普通入口和独立开关通过");
  await send({ type: "config", patch: { network: true } });
  assert((await state()).logs.some((l) => l.kind === "navigation"));
  assert((await state()).logs.some((l) => l.kind === "network"));
  await send({ type: "patch", host, patch: { enabled: false } });
  await page.locator(".ad-banner").waitFor({ state: "visible" });
  assert(await group.isVisible());
  assert.equal(await blocksRequest(auction), false);
  await send({
    type: "patch",
    host,
    patch: { enabled: true, level: "strict" },
  });
  await page.locator(".ad-banner").waitFor({ state: "hidden" });
  const blocked = await page.evaluate(() => {
    let prevented = false;
    navigation.addEventListener(
      "navigate",
      (event) => {
        prevented = event.defaultPrevented;
      },
      { once: true },
    );
    location.assign("https://unwanted.test/new");
    return prevented;
  });
  assert.equal(blocked, true, "强硬模式阻止脚本跨站跳走");
  await page.locator("aside div").dispatchEvent("contextmenu");
  await send({ type: "action", tab, action: "hide" });
  await page.keyboard.press("Enter");
  await page.locator("aside div").waitFor({ state: "hidden" });
  await page.reload();
  await page.locator("aside div").waitFor({ state: "hidden" });
  const rule = (await state()).site.rules[0];
  await send({ type: "remove", host, id: rule.id });
  await page.locator("aside div").waitFor({ state: "visible" });
  console.log("分站开关、随机 ID 与恢复通过");
  const insertVideo = (file) =>
    page.evaluate((file) => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div class="ts-im-video-wrapper">
          <div class="ts-im-button-sound"></div>
          <video preload="none" class="ts-im-video"><source src="https://media.test/${file}"></video>
          <div class="ts-im-progress-bar"></div>
        </div>`,
      );
    }, file);
  const wrapper = page.locator(".ts-im-video-wrapper");
  const video = wrapper.locator("video");
  for (const file of ["first.mp4", "second.mp4"]) {
    await insertVideo(file);
    await video.waitFor({ state: "visible" });
    await wrapper.evaluate((el) =>
      el.insertAdjacentHTML("beforeend", '<div class="ts-im-ad-link"></div>'),
    );
    await wrapper.waitFor({ state: "hidden" });
    await wrapper
      .locator(".ts-im-ad-link")
      .evaluate((el) => (el.className = ""));
    await video.waitFor({ state: "visible" });
    await page.reload();
  }
  await insertVideo("third.mp4");
  await video.dispatchEvent("contextmenu");
  await send({ type: "action", tab, action: "source" });
  await page.keyboard.press("Enter");
  await video.waitFor({ state: "hidden" });
  const sourceRule = (await state()).site.rules[0];
  assert.equal(sourceRule.data.host, "media.test");
  await video.locator("source").evaluate((el) => (el.src = "/article.mp4"));
  await video.waitFor({ state: "visible" });
  await send({ type: "remove", host, id: sourceRule.id });
  await wrapper.evaluate((el) => el.remove());
  console.log("浮窗整块隐藏、刷新换片与嵌套视频来源切换通过");
  // A different origin receives clicks inside the frame, even on the same page.
  await page.route("https://frame.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<body onclick="document.body.dataset.clicked=1" style="margin:0;height:100vh">广告</body>',
    }),
  );
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div id="slot" style="position:fixed;bottom:0;left:calc(50% - 150px);width:300px;height:100px"><iframe width="300" height="100" src="https://frame.test/banner?1"></iframe></div>',
    ),
  );
  const frame = page.locator("#slot iframe");
  const inside = frame.contentFrame().locator("body");
  await inside.waitFor();
  const rect = await frame.boundingBox();
  await page.bringToFront();
  await send({ type: "action", tab, action: "pick" });
  // Wait for Chrome to publish the new hit-test regions for the out-of-process frame.
  const paint = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  await paint();
  await page.mouse.move(rect.x + 150, rect.y + 50);
  await page.mouse.click(rect.x + 150, rect.y + 50);
  assert.equal(
    await inside.getAttribute("data-clicked"),
    null,
    "选择 iframe 不应点击广告内容",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.locator("#slot").waitFor({ state: "hidden" });
  const saved = (await state()).site.rules[0];
  assert.equal(saved.data.tag, "iframe");
  assert.equal(saved.data.host, "frame.test");
  const reloaded = page.waitForEvent(
    "framenavigated",
    (f) => f.url() === "https://frame.test/banner?2",
  );
  await frame.evaluate((el) => (el.src = "https://frame.test/banner?2"));
  await reloaded;
  await inside.waitFor({ state: "attached" });
  assert(await frame.isHidden());
  await send({ type: "action", tab, action: "undo" });
  await frame.waitFor({ state: "visible" });
  await send({ type: "action", tab, action: "pick" });
  await page.keyboard.press("Escape");
  await paint();
  await page.mouse.click(rect.x + 150, rect.y + 50);
  await frame.contentFrame().locator("body[data-clicked]").waitFor();
  console.log("跨域 iframe 选择、隐藏占位、撤销与退出通过");
  const matchesLock = (url) =>
    worker.evaluate(async (url) => {
      const dnr = chrome.declarativeNetRequest;
      const { matchedRules } = await dnr.testMatchOutcome({
        url,
        type: "main_frame",
      });
      return (await dnr.getDynamicRules()).some(
        (rule) =>
          rule.action.type === "modifyHeaders" &&
          matchedRules.some((m) => m.ruleId === rule.id),
      );
    }, url);
  assert(await matchesLock("https://missav.ws/ipzz-545-uncensored-leak"));
  assert.equal(await matchesLock("https://missav.ws.example.org/"), false);
  await send({
    type: "patch",
    host,
    patch: { noNewTabs: true, level: "smart" },
  });
  const challenge = await page.goto(new URL("/protected", page.url()).href);
  assert.equal(challenge.status(), 403);
  assert.equal(
    challenge.headers()["content-security-policy"],
    "object-src 'none'",
  );
  assert(
    await page.evaluate(() =>
      window.originalOpen.toString().includes("[native code]"),
    ),
  );
  await page.locator("#verification").waitFor();
  assert(
    await page
      .frameLocator("iframe")
      .locator("body")
      .evaluate(() => window.open.toString().includes("[native code]")),
  );
  const normal = await page.reload();
  assert.match(normal.headers()["content-security-policy"], /sandbox/);
  await page.locator(".ad-banner").waitFor({ state: "hidden" });
  await page.goto(new URL("/challenge-fallback", page.url()).href);
  assert(
    await page.evaluate(() => window.open.toString().includes("[native code]")),
  );
  await page.goto(new URL("/forbidden", page.url()).href);
  await page.locator(".ad-banner").waitFor({ state: "hidden" });
  console.log(
    "Cloudflare 验证页保留原始脚本接口和 CSP，同一网址恢复正常防护通过",
  );
  const playerUrl = new URL("/player", page.url()).href;
  const sandboxErrors = [];
  page.on("console", (message) => {
    if (message.text().includes("allow-popups"))
      sandboxErrors.push(message.text());
  });
  await page.goto(new URL("/early", playerUrl).href);
  const response = await page.goto(playerUrl);
  await options.evaluate(() => {
    window.newTabs = [];
    chrome.tabs.onCreated.addListener((tab) => window.newTabs.push(tab.id));
  });
  created.length = 0;
  ctx.on("page", countPage);
  await page.click("#rotate");
  await page.click("#blank");
  await page.click("#empty");
  await page.click("#relay");
  await page.click("form button");
  await page.click("#submit");
  await page.frameLocator("iframe").locator("a").click();
  await page.click("#self");
  await page.waitForURL("**/player#here");
  await page.click("#same");
  await page.waitForURL("**/player#playing");
  assert.equal(await page.getAttribute("#rotate", "data-playing"), "yes");
  ctx.off("page", countPage);
  assert.equal(created.length, 0, "禁止新标签页时任何目标均不得创建窗口");
  assert.deepEqual(await options.evaluate(() => window.newTabs), []);
  assert.deepEqual(sandboxErrors, [], "页面脚本应在调用原生弹窗前拦截");
  assert.match(response.headers()["content-security-policy"], /object-src/);
  await send({ type: "patch", host, patch: { noNewTabs: false } });
  await page.reload();
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.id = "sandbox";
    frame.sandbox = "allow-scripts allow-same-origin";
    frame.srcdoc = '<a target="_blank" href="/next">链接</a>';
    document.body.append(frame);
  });
  await page.frameLocator("#sandbox").locator("a").click();
  assert.deepEqual(sandboxErrors, [], "同源 iframe 自带沙箱限制也应提前处理");
  const restored = page.waitForEvent("popup");
  await page.click("form button");
  await (await restored).close();
  assert.equal(await options.evaluate(() => window.newTabs.length), 1);
  console.log("禁止新标签页时各路径均无沙箱弹窗报错，关闭后正常打开");
  await send({ type: "sync" });
  const old = (await state()).status;
  const installed = await worker.evaluate(
    async () => (await chrome.declarativeNetRequest.getDynamicRules()).length,
  );
  console.log("订阅状态", old);
  assert(old.domains > 30000);
  const alarm = await worker.evaluate(
    async () => await chrome.alarms.get("daily-subscriptions"),
  );
  assert(alarm);
  if (old.updated)
    assert(Math.abs(alarm.scheduledTime - old.updated - 86400000) < 10000);
  await worker.evaluate(() => {
    globalThis.fetch = async () => {
      throw Error("offline");
    };
  });
  await send({ type: "sync" });
  const failure = (await state()).status;
  assert.match(failure.error, /offline/);
  assert.equal(failure.updated, old.updated);
  assert.equal(
    await worker.evaluate(
      async () => (await chrome.declarativeNetRequest.getDynamicRules()).length,
    ),
    installed,
  );
  console.log("更新失败保留规则通过");
} finally {
  await ctx.close();
  server.close();
}
