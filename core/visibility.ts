import { backdropSelector, dialogSelector } from "./detection";
export const marker = "data-jingjie-hidden";
const scroll = "data-jingjie-scroll";
export function visibility() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    "[" +
      marker +
      "]{display:none!important}[" +
      scroll +
      "]{overflow-y:auto!important}",
  );
  document.adoptedStyleSheets.push(sheet);
  const retries = new WeakMap<Element, { start: number; count: number }>();
  const inline = new WeakMap<
    HTMLElement,
    { display: string; priority: string }
  >();
  let marked = new Set<Element>();
  function repair(el: Element) {
    if (!marked.has(el)) return;
    const shadow =
      el instanceof HTMLElement && el.getRootNode() instanceof ShadowRoot;
    if (
      el.hasAttribute(marker) &&
      (!shadow ||
        (el.style.display === "none" &&
          el.style.getPropertyPriority("display") === "important"))
    )
      return;
    const now = performance.now();
    let attempts = retries.get(el);
    if (!attempts || now - attempts.start > 2000) {
      attempts = { start: now, count: 0 };
      retries.set(el, attempts);
    }
    if (++attempts.count > 6) return;
    if (!el.hasAttribute(marker)) el.setAttribute(marker, "");
    // 文档级样式不穿透影子树。仅在影子树内暂存并覆盖行内 display。
    if (shadow) {
      if (!inline.has(el))
        inline.set(el, {
          display: el.style.display,
          priority: el.style.getPropertyPriority("display"),
        });
      el.style.setProperty("display", "none", "important");
    }
  }
  function apply(next: Set<Element>, recover: boolean) {
    let unlock = false;
    if (recover) {
      const dialogs = [...next].filter(
        (el) =>
          el.matches(dialogSelector) &&
          !el.hasAttribute("hidden") &&
          el.getAttribute("aria-hidden") !== "true",
      );
      if (dialogs.length) {
        const other = [
          ...document.querySelectorAll(
            "dialog[open],[aria-modal=true],.modal.show,.modal.in",
          ),
        ].some(
          (el) =>
            !next.has(el) &&
            !el.closest("[" + marker + "]") &&
            el.checkVisibility({
              visibilityProperty: true,
              opacityProperty: true,
            }),
        );
        if (!other) {
          for (const dialog of dialogs) {
            for (const sibling of [
              dialog.previousElementSibling,
              dialog.nextElementSibling,
            ])
              if (
                sibling?.matches(backdropSelector) &&
                !sibling.childElementCount &&
                !sibling.textContent?.trim()
              )
                next.add(sibling);
          }
          unlock = true;
        }
      }
    }
    for (const el of [document.body, document.documentElement]) {
      const locked =
        unlock &&
        (el.hasAttribute(scroll) ||
          ["hidden", "clip"].includes(getComputedStyle(el).overflowY));
      el.toggleAttribute(scroll, locked);
    }
    for (const el of marked)
      if (!next.has(el)) {
        el.removeAttribute(marker);
        retries.delete(el);
        if (el instanceof HTMLElement) {
          const previous = inline.get(el);
          if (
            previous &&
            el.style.display === "none" &&
            el.style.getPropertyPriority("display") === "important"
          )
            el.style.setProperty(
              "display",
              previous.display,
              previous.priority,
            );
          inline.delete(el);
        }
      }
    marked = next;
    for (const el of marked) repair(el);
  }
  function dispose() {
    if (document.body) apply(new Set(), false);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (item) => item !== sheet,
    );
  }
  return { apply, repair, dispose, has: (el: Element) => marked.has(el) };
}
