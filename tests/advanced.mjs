import { chromium } from "playwright";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const path = resolve("dist/chrome-mv3");
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  executablePath: process.env.CHROME_BIN,
  args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
});
try {
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const options = await ctx.newPage();
  await options.goto(
    "chrome-extension://" + new URL(worker.url()).host + "/options.html",
  );
  const host = "sample.test";
  const send = async (type, data = {}) => {
    const result = await options.evaluate(
      (message) => chrome.runtime.sendMessage(message),
      { type, host, ...data },
    );
    assert(!result?.error, result?.error);
    return result;
  };
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.route(/^https:\/\/.*[.]test\//, (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        new URL(route.request().url()).hostname === "frame.test"
          ? '<div class="ad-banner">ad</div><main>player</main>'
          : '<!doctype html><body><main>正文</main><div id="original" class="ad-banner">ad</div><div class="ad-banner" style="display:block!important" id="forced">ad</div><div id="component"></div><iframe src="https://frame.test/frame"></iframe><iframe srcdoc="<div class=ad-banner>ad</div><main>正文</main>"></iframe></body>',
    }),
  );
  await page.goto("https://sample.test/");
  const hidden = async (s) => {
    const el = page.locator(s);
    await el.waitFor({ state: "attached" });
    await el.waitFor({ state: "hidden" });
  };
  const visible = (s) => page.locator(s).waitFor({ state: "visible" });
  const insert = (html) =>
    page.evaluate(
      (h) => document.body.insertAdjacentHTML("beforeend", h),
      html,
    );
  const patch = (patch) => send("patch", { patch });
  await hidden("#original");
  await hidden("#forced");
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><script>
        window.messages = [];
        onmessage = e => messages.push(e.data);
      </script><body>Turnstile`,
    }),
  );
  await insert(
    '<iframe id="turnstile" src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/test"></iframe>',
  );
  const widget = page.frameLocator("#turnstile").locator("body");
  await widget.waitFor();
  assert.deepEqual(
    await widget.evaluate(() =>
      [
        window.open,
        Element.prototype.attachShadow,
        HTMLAnchorElement.prototype.click,
      ].map((fn) => fn.toString().includes("[native code]")),
    ),
    [true, true, true],
  );
  assert.deepEqual(await widget.evaluate(() => window.messages), []);
  await page.locator("#turnstile").evaluate((el) => el.remove());
  console.log("嵌入式 Turnstile 保留原生接口且不接收布局探测消息通过");
  await page
    .locator("#original")
    .evaluate((el) => el.removeAttribute("data-jingjie-hidden"));
  await hidden("#original");
  for (const iframe of ["iframe[src]", "iframe[srcdoc]"]) {
    const frame = page.frameLocator(iframe);
    await frame.locator("main").waitFor();
    await frame.locator(".ad-banner").waitFor({ state: "hidden" });
  }
  await insert(
    '<div id="frameBox" style="min-height:160px"><iframe id="solo" srcdoc="<div class=ad-banner>ad</div>"></iframe></div>',
  );
  await hidden("#frameBox");
  await page
    .frameLocator("#solo")
    .locator("body")
    .evaluate((el) =>
      el.insertAdjacentHTML("beforeend", "<main>normal</main>"),
    );
  await visible("#frameBox");
  await page.frameLocator("#solo").locator("main").waitFor();
  await page
    .locator("#component")
    .evaluate(
      (el) =>
        (el.attachShadow({ mode: "open" }).innerHTML =
          '<span class="ad-banner" id="shadow" style="display:block!important">ad</span><b>正文</b>'),
    );
  await hidden("#shadow");
  await visible("#component b");
  await page.locator("#solo").evaluate((el) => el.remove());
  await patch({ enabled: false });
  await visible("#forced");
  await visible("#shadow");
  await page.frameLocator("iframe[src]").locator(".ad-banner").waitFor();
  await patch({ enabled: true });
  await hidden("#shadow");
  console.log("恢复检测、用户样式、跨站与 srcdoc 子帧、动态 Shadow DOM 通过");
  await insert(
    '<section id="feed"><article id="random982"><span>Sponsored</span><a href="https://shop.test/deal" rel="sponsored">商品</a></article><article id="suspect"><span>推广</span><a href="https://shop.test/deal">折扣</a></article><article id="news"><span>新闻</span><a href="https://shop.test/deal">阅读</a></article></section><form><div id="pay"><span>推广</span><a rel="sponsored" href="https://pay.test/">支付</a></div></form>',
  );
  await hidden("#random982");
  await visible("#suspect");
  await visible("#pay");
  await patch({ adLevel: "strict" });
  await hidden("#suspect");
  await visible("#news");
  await visible("#pay");
  await patch({ adLevel: "soft" });
  await visible("#random982");
  await hidden("#original");
  await patch({ adLevel: "smart" });
  await hidden("#random982");
  await insert(
    '<article id="tracked"><span>推广</span><a href="https://ad.doubleclick.net/offer">信息</a></article>',
  );
  await hidden("#tracked");
  const feedback = "article|span/a|inline|shop.test|";
  await send("feedback", { pattern: feedback });
  await visible("#random982");
  await send("config", { patch: { feedback: {} } });
  await hidden("#random982");
  await insert(
    '<div id="shade" class="modal-backdrop"></div><div id="alert" role="dialog" aria-modal="true" style="position:fixed"><p>请关闭广告拦截插件</p><button aria-label="关闭">关闭</button></div>',
  );
  await page.evaluate(() => (document.body.style.overflow = "hidden"));
  await hidden("#alert");
  await hidden("#shade");
  await page.waitForFunction(
    () => getComputedStyle(document.body).overflowY === "auto",
  );
  await insert(
    '<div role="dialog" id="auth" aria-modal="true"><form><input type="password"></form></div>',
  );
  await visible("#auth");
  await page.waitForFunction(
    () => getComputedStyle(document.body).overflowY === "hidden",
  );
  await page.evaluate(() =>
    document
      .querySelectorAll("#shade,#alert,#auth")
      .forEach((el) => el.remove()),
  );
  console.log("三档评分、保护正常内容、关联遮罩与滚动恢复通过");
  await insert(
    '<div id="player"><video id="movie" controls></video><div class="pause-ad" id="paused">广告</div><video data-ad-video="1" id="clip"></video></div>',
  );
  await hidden("#paused");
  await hidden("#clip");
  await visible("#movie");
  await send("config", { patch: { video: false } });
  await visible("#clip");
  await send("config", { patch: { video: true } });
  await hidden("#clip");
  await page
    .locator("#clip")
    .evaluate((el) => el.removeAttribute("data-ad-video"));
  await visible("#clip");
  const mediaMatch = (path) =>
    worker.evaluate(async (path) => {
      const dnr = chrome.declarativeNetRequest;
      const { matchedRules } = await dnr.testMatchOutcome({
        url: "https://stream.test/" + path,
        initiator: "https://sample.test/",
        type: "xmlhttprequest",
      });
      return matchedRules.length > 0;
    }, path);
  assert(await mediaMatch("preroll-ads/sale.m3u8"));
  assert.equal(await mediaMatch("episodes/normal.m3u8"), false);
  console.log("独立贴片、暂停浮层、广告清单和正片复用通过");
  await insert(
    "<button id=\"watch\" onclick=\"window.open('/first'); window.open('/second')\">播放</button>",
  );
  const opened = [];
  ctx.on("page", (tab) => opened.push(tab));
  await Promise.all([page.waitForEvent("popup"), page.click("#watch")]);
  await page.waitForTimeout(300);
  assert.equal(opened.length, 1);
  await opened[0].close();
  console.log("同一次点击只允许一个普通窗口通过");
  await insert(
    '<button id="redirect" onclick="setTimeout(()=>location.assign(\'https://unrelated.test/offer\'),1500)">播放</button>',
  );
  await page.click("#redirect");
  await page.waitForTimeout(1800);
  assert.equal(page.url(), "https://sample.test/");
  await insert(
    "<button id=\"double\" onclick=\"window.open('https://accounts.test/login');window.open('https://accounts.test/login')\">登录</button>",
  );
  await Promise.all([page.waitForEvent("popup"), page.click("#double")]);
  await page.waitForTimeout(300);
  assert.equal(opened.length, 2);
  await opened[1].close();
  await page.evaluate(() => {
    history.pushState({}, "", "#second");
    addEventListener(
      "popstate",
      () => location.assign("https://unrelated.test/replaced"),
      { once: true },
    );
    history.back();
  });
  await page.waitForTimeout(450);
  assert.equal(page.url(), "https://sample.test/");
  const tab = await options.evaluate(
    async () =>
      (await chrome.tabs.query({ url: "https://sample.test/*" }))[0].id,
  );
  await send("temporary", { tab, enabled: true });
  await page.reload();
  await visible("#original");
  assert.equal((await send("state", { tab })).temporary, true);
  await send("temporary", { tab, enabled: false });
  await page.reload();
  await hidden("#original");
  console.log("延迟跳转、登录窗口预算与标签页临时放行通过");
  await options.goto(options.url().split("#")[0] + "#general");
  await options
    .getByLabel("默认广告过滤")
    .selectOption("strict", { timeout: 3500 });
  await hidden("#original");
  await send("adLevel", { value: "" });
  assert.equal((await send("state")).site.adLevel, "strict");
  const pattern = "aside|a|fixed|offers.test|";
  for (const name of ["first", "second", "third"])
    await send("add", {
      host: name + ".test",
      rule: {
        id: name,
        label: "浮动推广",
        kind: "hide",
        enabled: true,
        data: { tag: "aside", pattern },
      },
    });
  await insert(
    '<aside id="learn" style="position:fixed"><a href="https://offers.test/product">推广商品</a></aside>',
  );
  await visible("#learn");
  await options.goto(options.url().split("#")[0] + "#rules");
  await options
    .getByRole("button", { name: "启用跨站规则" })
    .click({ timeout: 5000 });
  await hidden("#learn");
  await options.getByRole("button", { name: "删除跨站规则" }).click();
  await visible("#learn");
  console.log("三站建议、用户确认及删除跨站规则通过");
  await options.getByRole("link", { name: "网站管理" }).click();
  const search = options.getByRole("searchbox", { name: "搜索域名" });
  const domains = options.locator("summary");
  const first = domains.filter({ hasText: "first.test" });
  await first.waitFor({ timeout: 5000 });
  const allDomains = await domains.allTextContents();
  assert(allDomains.includes("second.test"));
  assert.equal(await options.getByRole("checkbox").count(), 0);
  await search.fill(" FIRst ");
  assert.deepEqual(await domains.allTextContents(), ["first.test"]);
  await first.click();
  const tabs = options.getByRole("checkbox", { name: /禁止本站新标签页/ });
  await tabs.check();
  await first.press("Enter");
  await tabs.waitFor({ state: "hidden" });
  await search.fill("missing.test");
  await options.getByText("没有匹配的网站").waitFor();
  await search.clear();
  assert.deepEqual(await domains.allTextContents(), allDomains);
  await options.waitForFunction(
    async () => {
      const { config } = await chrome.storage.local.get("config");
      return config.sites["first.test"].noNewTabs;
    },
    null,
    { timeout: 5000 },
  );
  assert.equal(
    (await send("state", { host: "second.test" })).site.noNewTabs,
    false,
  );
  console.log("网站列表默认合拢、域名搜索、展开收起和独立设置保存通过");
  await send("config", { patch: { visual: true } });
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 80;
    const context = canvas.getContext("2d");
    for (let i = 0; i < 8; i++) {
      context.fillStyle = "rgb(" + i * 32 + ",0,35)";
      context.fillRect(10 * i, 0, 10, 80);
    }
    for (const id of ["pictured", "copy"]) {
      const img = new Image();
      img.id = id;
      img.src = canvas.toDataURL();
      document.body.append(img);
      await img.decode();
    }
  });
  await page.locator("#pictured").dispatchEvent("contextmenu");
  await send("action", { tab, action: "hide" });
  await page.keyboard.press("Enter");
  await hidden("#pictured");
  await hidden("#copy");
  await send("config", { patch: { visual: false } });
  await visible("#copy");
  await hidden("#pictured");
  await send("action", { tab, action: "undo" });
  await visible("#pictured");
  console.log("本地图片特征、关闭比对与撤销通过");
  assert.deepEqual(errors, []);

  const embedded = page.frameLocator("iframe[src]").locator("body");
  await patch({ noNewTabs: true });
  await page.reload();
  await hidden("#original");
  await embedded.evaluate((body) => {
    window.addEventListener(
      "cleanpage:blocked",
      () => (body.dataset.blocked = "yes"),
    );
    body.insertAdjacentHTML(
      "beforeend",
      `<button onclick="window.open('/offer')">播放</button>`,
    );
  });
  const tabCount = ctx.pages().length;
  await embedded.locator("button").click();
  assert.equal(await embedded.getAttribute("data-blocked"), "yes");
  assert.equal(
    ctx.pages().length,
    tabCount,
    "跨域子页应遵循顶层站点的弹窗限制",
  );
  await options.evaluate(
    (tabId) =>
      chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        files: ["content-scripts/navigation.js"],
      }),
    tab,
  );
  const notifications = await page.evaluate(() => {
    let count = 0;
    const el = document.createElement("div");
    el.addEventListener("cleanpage:shadow", () => count++);
    el.attachShadow({ mode: "open" });
    return count;
  });
  assert.equal(notifications, 1, "再次注入时不应重复代理页面接口");
  await page.evaluate(() => {
    window.pageSubmit = () => {};
    HTMLFormElement.prototype.submit = window.pageSubmit;
  });

  // 页面级 pageerror 收不到扩展隔离环境中的异常。
  const session = await ctx.newCDPSession(page);
  let extensionContext;
  session.on("Runtime.executionContextCreated", ({ context }) => {
    if (context.origin.startsWith("chrome-extension://"))
      extensionContext = context.id;
  });
  session.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
    errors.push(
      exceptionDetails.exception?.description ?? exceptionDetails.text,
    );
  });
  await session.send("Runtime.enable");
  assert(extensionContext);
  await options.evaluate(() => {
    setTimeout(() => chrome.runtime.reload(), 0);
  });
  const invalid = await session.send("Runtime.evaluate", {
    contextId: extensionContext,
    expression: `new Promise(resolve => {
      const timer = setInterval(() => {
        if (!chrome.runtime?.id) {
          clearInterval(timer);
          resolve(true);
        }
      }, 20);
      setTimeout(() => resolve(false), 5000);
    })`,
    awaitPromise: true,
  });
  assert.equal(invalid.result.value, true);
  await insert('<div id="late-ad" class="ad-banner">ad</div>');
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("cleanpage:blocked", {
        detail: { url: "https://popup.test/", reason: "test" },
      }),
    );
    return new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  assert.deepEqual(errors, []);
  assert(
    await page.locator("#late-ad").isVisible(),
    "失效脚本应停止扫描新元素",
  );
  assert(await page.locator("#original").isVisible(), "失效后应清除旧隐藏标记");
  assert(
    await page.evaluate(() => window.open.toString().includes("[native code]")),
    "失效后应释放页面的弹窗代理",
  );
  assert(
    await page.evaluate(
      () => HTMLFormElement.prototype.submit === window.pageSubmit,
    ),
    "保留网站自行安装的处理函数",
  );
  console.log("扩展重载后旧页面停止过滤和消息上报，无未捕获异常");
} finally {
  await ctx.close();
}
