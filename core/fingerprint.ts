import type { Rule } from "./model";

type Features = Rule["data"];
export function sourceHost(el: Element) {
  const videoSource = el.matches("video:not([src])")
    ? el.querySelector(":scope > source[src]")
    : null;
  const resource =
    videoSource ??
    el.closest("[src],a[href]") ??
    el.querySelector(
      "img[src],iframe[src],video[src],video > source[src],a[href]",
    );
  const url = resource?.getAttribute("src") || resource?.getAttribute("href");
  if (!url) return "";
  try {
    const parsed = new URL(url, document.baseURI);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.hostname : "";
  } catch {
    return "";
  }
}
function classes(el: Element) {
  return Array.from(el.classList)
    .filter((name) => !/[0-9]{4,}/.test(name))
    .sort()
    .slice(0, 6)
    .join(" ");
}
export function fingerprint(el: Element): Features {
  const path: string[] = [];
  for (
    let node: Element | null = el;
    node && node !== document.body;
    node = node.parentElement
  ) {
    let index = 1;
    for (
      let prev = node.previousElementSibling;
      prev;
      prev = prev.previousElementSibling
    )
      if (prev.localName === node.localName) index++;
    path.unshift(node.localName + ":" + index);
  }
  const parent = el.parentElement;
  const shape = Array.from(el.children)
    .slice(0, 5)
    .map((child) => child.localName)
    .join("/");
  return {
    tag: el.localName,
    id: el.id,
    classes: classes(el),
    path: path.join(">"),
    parent: parent ? parent.localName + "." + classes(parent) : "",
    host: sourceHost(el),
    shape,
    role: el.getAttribute("role") || el.getAttribute("data-testid") || "",
  };
}
function matches(el: Features, rule: Rule) {
  const target = rule.data;
  if (rule.kind === "source")
    return Boolean(el.host && el.host === target.host);
  if (el.tag !== target.tag) return false;
  const same = (key: string) => Boolean(target[key] && target[key] === el[key]);
  const precise = target.id
    ? same("id")
    : same("path") &&
      (!target.classes || same("classes")) &&
      (!target.host || same("host"));
  if (precise || rule.kind === "exact" || rule.kind === "keep") return precise;
  if (target.similar)
    return same("classes") || (same("host") && same("parent") && same("shape"));

  if (same("path") && (same("classes") || same("host") || same("role")))
    return true;

  const stem = (id: string) => id?.replace(/[0-9a-f]{8,}|\d+/gi, "*");
  const prefix =
    target.id &&
    stem(target.id).length >= 4 &&
    stem(target.id) === stem(el.id ?? "");
  const signals = [same("classes"), same("host"), same("role"), prefix].filter(
    Boolean,
  ).length;
  return (
    signals >= 1 &&
    signals +
      Number(same("parent")) +
      Number(same("shape")) +
      Number(same("path")) >=
      3
  );
}
export function matchRule(el: Features, rules: Rule[]) {
  let hit: Rule | undefined;
  for (const rule of rules) {
    if (!rule.enabled || !matches(el, rule)) continue;
    if (rule.kind === "keep") return rule;
    hit ??= rule;
  }
  return hit;
}
