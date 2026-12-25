import { patternFor, visualKey } from "./learning";
import { fingerprint, sourceHost, matchRule } from "./fingerprint";
import { canSelect, type PageFilter } from "./filter-page";
import { levels, type Site, type Rule } from "./model";
import type { ContentRuntime } from "./content-runtime";

export function createPicker(filter: PageFilter, runtime: ContentRuntime) {
  const { ctx, request, send } = runtime;
  const host = document.createElement("div");
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important";
  const root = host.attachShadow({ mode: "closed" });
  document.documentElement.append(host);
  const style = document.createElement("style");
  style.textContent = `*{box-sizing:border-box;font:14px/1.5 system-ui;color:#124336}
 button,section{pointer-events:auto;cursor:pointer;background:#e3f8ee;border:0;padding:8px 13px;border-radius:10px}
 button:hover,button:first-of-type{background:#12644f;color:white}button:hover{filter:brightness(.92)}
 section{cursor:default;position:fixed;bottom:24px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:center;width:max-content;max-width:94vw;max-height:45vh;overflow:auto;background:white;border-radius:17px;padding:13px;box-shadow:0 5px 35px #092f3040;border:1px solid #dcece6}
 strong{font-weight:600;padding:0 7px;overflow-wrap:anywhere;max-width:320px}
 aside{position:fixed;background:#4adeab38;outline:3px solid #0ba67b;border-radius:5px}
 #surface{position:fixed;inset:0;pointer-events:auto;cursor:crosshair;touch-action:none}
 section.above{top:24px;bottom:auto}
 #surface:not([hidden]) ~ section,#surface:not([hidden]) ~ section strong{pointer-events:none}
 #surface:not([hidden]) ~ section button{pointer-events:auto}
 #ball{position:fixed;width:42px;height:42px;touch-action:none;transition:opacity .25s;border-radius:50%;padding:0;font-weight:bold;box-shadow:0 3px 15px #0a33283d;border:2px solid #baf4da}
 #ball:hover,#ball:focus{opacity:1!important}[hidden]{display:none!important}`;
  const panel = document.createElement("section"),
    ball = document.createElement("button"),
    box = document.createElement("aside");
  const surface = document.createElement("div");
  surface.id = "surface";
  surface.tabIndex = -1;
  root.append(style, surface, box, ball, panel);
  ball.textContent = "净";
  ball.id = "ball";
  ball.title = "净界 · 拖动调整位置";
  ball.hidden = true;
  let site: Site, target: Element | undefined, context: Element | undefined;
  let controller = new AbortController(),
    timer = 0;
  let visual = false,
    learning = false;
  const history: Array<() => void | Promise<void>> = [];
  async function apply(message: object) {
    const result = await send(message);
    if (!result) throw new Error("扩展请求失败");
    if (result.error) throw new Error(result.error);
  }
  ctx.onInvalidated(() => {
    clearTimeout(timer);
    controller.abort();
    host.remove();
  });
  function close() {
    clearTimeout(timer);
    controller.abort();
    controller = new AbortController();
    filter.preview(false);
    box.hidden = true;
    surface.hidden = true;
    panel.hidden = true;
    panel.classList.remove("above");
    target = undefined;
  }
  close();
  function show(label: string, actions: Record<string, () => void> = {}) {
    if (ctx.isInvalid) return;
    clearTimeout(timer);
    panel.hidden = false;
    const title = document.createElement("strong");
    title.textContent = label;
    panel.replaceChildren(title);
    for (const [name, run] of Object.entries(actions)) {
      const button = document.createElement("button");
      button.textContent = name;
      button.onclick = run;
      panel.append(button);
    }
    if (!Object.keys(actions).length) timer = window.setTimeout(close, 2500);
  }
  function outline(el: Element) {
    const rect = el.getBoundingClientRect();
    if (el instanceof HTMLIFrameElement)
      panel.classList.toggle(
        "above",
        rect.top + rect.height / 2 > innerHeight / 2,
      );
    box.hidden = false;
    Object.assign(box.style, {
      left: rect.left + "px",
      top: rect.top + "px",
      width: rect.width + "px",
      height: rect.height + "px",
    });
  }
  async function undo() {
    close();
    const last = history.pop();
    if (!last) return show("暂无可撤销的操作");
    try {
      await last();
      show("已撤销");
    } catch {
      history.push(last);
      show("撤销失败");
    }
  }
  function save(el: Element, rule: Rule) {
    close();
    filter.reset(el);
    void apply({ type: "add", rule })
      .then(() => {
        history.push(() => apply({ type: "remove", id: rule.id }));
        show("已保存 · " + rule.label, { 撤销: undo, 关闭: close });
        timer = window.setTimeout(close, 4000);
      })
      .catch(() => show("规则保存失败"));
  }
  function ruleFor(el: Element, mode: string): Rule {
    const data = fingerprint(el);
    if (mode === "hide" || mode === "similar" || mode === "keep") {
      const pattern = learning ? patternFor(el) : "";
      if (pattern) data.pattern = pattern;
      if (visual && mode !== "keep") {
        const key = visualKey(el);
        if (key) data.visual = key;
      }
    }
    if (mode === "similar") data.similar = "1";
    const kind =
      mode === "exact" || mode === "source" || mode === "keep" ? mode : "hide";
    const name = (
      {
        keep: "保留",
        source: "来源",
        exact: "精确隐藏",
        similar: "同类隐藏",
        hide: "智能隐藏",
      } as Record<string, string>
    )[mode];
    const label =
      name +
      " · " +
      (mode === "source"
        ? data.host || ""
        : data.id || data.classes || data.tag || "元素"
      ).slice(0, 55);
    return {
      data,
      kind,
      label,
      id: crypto.getRandomValues(new Uint32Array(4)).join("-"),
      enabled: true,
    };
  }
  function confirm(el: Element, mode: string) {
    close();
    outline(el);
    if (mode === "temp") {
      filter.hide(el);
      history.push(() => filter.restore(el));
      close();
      show("已临时隐藏");
      return;
    }
    const rule = ruleFor(el, mode);
    if (
      mode === "source" &&
      (!sourceHost(el) || rule.data.host === location.hostname)
    ) {
      close();
      show("未找到第三方来源");
      return;
    }
    const candidates =
      mode === "source"
        ? document.querySelectorAll("img,iframe,video,a[href]")
        : document.getElementsByTagName(el.localName);
    const count = Array.from(candidates).filter((node) =>
      matchRule(fingerprint(node), [rule]),
    ).length;
    show(rule.label + " · 预计匹配 " + count + " 项", {
      确认: () => save(el, rule),
      返回: () => choose(el),
      取消: close,
    });
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Enter" || event.isComposing || event.repeat) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        save(el, rule);
      },
      { capture: true, signal: controller.signal },
    );
  }
  function choose(el: Element) {
    close();
    outline(el);
    show(
      el instanceof HTMLIFrameElement
        ? "整块 iframe · " + (sourceHost(el) || "内嵌页面")
        : filter.score(el)
          ? "推广特征 " + filter.score(el) + " 分"
          : "选择处理方式",
      {
        智能隐藏: () => confirm(el, "hide"),
        精确隐藏: () => confirm(el, "exact"),
        隐藏同类: () => confirm(el, "similar"),
        屏蔽来源: () => confirm(el, "source"),
        仅本次: () => confirm(el, "temp"),
        取消: close,
      },
    );
    panel.querySelector("button")?.focus({ preventScroll: true });
  }
  function pick() {
    close();
    show("点击选择 · 滚轮向上扩大范围 · Esc 退出", { 取消: close });
    surface.hidden = false;
    surface.focus({ preventScroll: true });
    const options = { capture: true, signal: controller.signal };
    let stack: Element[] = [];
    // Frame documents handle their own pointer events. Hit-test the parent
    // document through the picker surface so the frame itself is selectable.
    function hit(event: MouseEvent) {
      const el = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((node) => node !== host);
      return el && canSelect(el) ? el : undefined;
    }
    surface.addEventListener(
      "mousemove",
      (event) => {
        const el = hit(event);
        if (el === (stack[0] ?? target)) return;
        target = el;
        stack = [];
        if (target) outline(target);
        else box.hidden = true;
      },
      options,
    );
    surface.addEventListener(
      "wheel",
      (event) => {
        if (!target) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (
          event.deltaY < 0 &&
          target.parentElement &&
          canSelect(target.parentElement)
        ) {
          stack.push(target);
          target = target.parentElement;
        } else if (event.deltaY > 0) target = stack.pop() || target;
        outline(target);
      },
      { ...options, passive: false },
    );
    surface.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        const el = hit(event);
        if (el) choose(stack[0] === el && target ? target : el);
      },
      options,
    );
  }
  function review() {
    close();
    const entries = [...filter.hidden].filter(([el]) => el.isConnected);
    if (!entries.length) {
      show("当前页面没有已隐藏的元素");
      return;
    }
    filter.preview(true);
    function view(index: number) {
      const [el, hit] = entries[index]!;
      el.scrollIntoView({ block: "center", behavior: "instant" });
      outline(el);
      const actions: Record<string, () => void> = {
        恢复一次: () => {
          close();
          filter.restore(el);
          const pattern = learning ? patternFor(el) : "";
          if (pattern)
            void apply({ type: "feedback", pattern }).catch(() =>
              show("反馈保存失败"),
            );
        },
        永久保留: () => save(el, ruleFor(el, "keep")),
      };
      if (hit.id)
        actions["删除规则"] = () => {
          close();
          void apply({ type: "remove", id: hit.id }).catch(() =>
            show("删除失败"),
          );
        };
      if (entries.length > 1)
        actions["下一项"] = () => view((index + 1) % entries.length);
      actions["完成"] = close;
      show(index + 1 + " / " + entries.length + " · " + hit.label, actions);
    }
    view(0);
  }
  function patch(patch: Partial<Site>) {
    close();
    void apply({ type: "patch", patch }).catch(() => show("设置保存失败"));
  }
  function menu() {
    if (!panel.hidden) {
      close();
      return;
    }
    const next = ({ soft: "smart", smart: "strict", strict: "soft" } as const)[
      site.level
    ];
    show("净界 · " + levels[site.level], {
      选择元素: pick,
      恢复: review,
      撤销: undo,
      ["切换到" + levels[next]]: () => patch({ level: next }),
      [site.enabled ? "暂停本站" : "启用本站"]: () =>
        patch({ enabled: !site.enabled }),
      设置: () => void send({ type: "options" }),
      关闭悬浮球: () => patch({ ball: false }),
      收起: close,
    });
  }
  let position = { right: true, y: 0.68 },
    dragged = false;
  function place() {
    ball.style.left =
      (position.right ? Math.max(0, innerWidth - 48) : 6) + "px";
    ball.style.top =
      Math.max(0, Math.min(innerHeight - 44, innerHeight * position.y)) + "px";
  }
  void request(() => chrome.storage.local.get("ballPosition")).then(
    (result) => {
      if (!result) return;
      const saved = result.ballPosition as Partial<typeof position> | undefined;
      if (typeof saved?.right === "boolean" && typeof saved.y === "number") {
        position = { right: saved.right, y: saved.y };
      }
      place();
    },
  );
  ball.onpointerdown = (e) => {
    dragged = false;
    ball.setPointerCapture(e.pointerId);
    ball.onpointermove = (move) => {
      if (Math.hypot(move.clientX - e.clientX, move.clientY - e.clientY) < 5)
        return;
      dragged = true;
      position = {
        right: move.clientX >= innerWidth / 2,
        y: (move.clientY - 21) / innerHeight,
      };
      place();
      ball.style.left = move.clientX - 21 + "px";
    };
  };
  ball.onlostpointercapture = () => {
    ball.onpointermove = null;
    place();
    if (dragged)
      void request(() => chrome.storage.local.set({ ballPosition: position }));
  };
  ball.onclick = (e) => {
    if (!dragged || !e.detail) menu();
  };
  ctx.addEventListener(window, "resize", place);
  ctx.addEventListener(document, "fullscreenchange", () => {
    ball.hidden = !site?.ball || !!document.fullscreenElement;
  });
  ctx.addEventListener(
    window,
    "contextmenu",
    (event) => {
      context = event.target instanceof Element ? event.target : undefined;
    },
    { capture: true },
  );
  ctx.addEventListener(
    window,
    "keydown",
    (event) => {
      if (event.key === "Escape" && !panel.hidden) close();
    },
    { capture: true },
  );
  return {
    update(
      next: Site,
      opacity: number,
      options: { visual: boolean; learning: boolean },
    ) {
      visual = options.visual;
      learning = options.learning;
      site = next;
      ball.hidden = !site.ball || !!document.fullscreenElement;
      ball.style.opacity = String(opacity);
      place();
    },
    action(name: string) {
      if (name === "pick") pick();
      else if (name === "undo") undo();
      else if (name === "review") review();
      else if (
        context &&
        canSelect(context) &&
        ["hide", "similar", "source", "temp"].includes(name)
      )
        confirm(context, name);
    },
  };
}
