import type { Level } from "./model";
import { sourceHost } from "./fingerprint";
import { patternFor } from "./learning";

export interface DetectionSettings {
  generic: boolean;
  video: boolean;
  visual: boolean;
  approved: string[];
  feedback: Record<string, number>;
}
export const dialogSelector =
  'dialog[open],[role="dialog"],[aria-modal="true"],.modal,.popup,[class*="adblock" i],[id*="adblock" i]';
export const backdropSelector =
  '.modal-backdrop,.modal-overlay,.popup-mask,.overlay-backdrop,[data-backdrop="true"]';
export const candidateSelector =
  ':is(div,aside,section,article,li):has(> a[href],> [rel~="sponsored"],> [data-ad-id],> [data-campaign-id]),[data-ad-id],[data-ad-unit],[data-ad-slot],[data-campaign-id],[data-creative-id],article,li:has(a[rel~="sponsored"])';
const protectedArea =
  'form,nav,header,[role="navigation"],[role="search"],main[role=main] > form';
const controls =
  'input:not([type=hidden]),textarea,select,form,nav,main,[autocomplete="one-time-code"],iframe[src*="captcha"]';
const sensitive =
  /验证码|驗證碼|支付|登录|登入|隐私|隱私|同意条款|年龄验证|captcha|sign in|log in|checkout|payment|privacy|cookie consent|age verification/i;
export function protectedContent(el: Element) {
  return !!el.closest(protectedArea) || !!el.querySelector(controls);
}
export function blockingNotice(el: Element, level: Level) {
  if (protectedContent(el)) return false;
  const text = el.textContent?.trim() ?? "";
  if (
    text.length > 700 ||
    sensitive.test(text) ||
    !/((关闭|停用|禁用|關閉|偵測到|检测到).{0,18}(广告|廣告).{0,6}(拦截|屏蔽|阻挡|攔截|阻擋)|(disable|turn off|detected|pause).{0,24}ad[ -]?block|ad[ -]?block(er)?.{0,20}detected)/i.test(
      text,
    )
  )
    return false;
  const modal =
    el.matches("dialog[open],[aria-modal=true],[role=dialog]") ||
    getComputedStyle(el).position === "fixed";
  return (
    modal &&
    (level === "strict" ||
      !!el.querySelector(
        'button[aria-label*="关闭"],button[aria-label*="關閉"],button[aria-label="close" i],[data-dismiss],button.close',
      ))
  );
}
const label =
  /^(广告|廣告|推广|推廣|赞助|贊助|sponsored|advertisement|promoted|paid promotion)$/i;
export function assess(el: Element, feedback: Record<string, number>) {
  if (el.childElementCount > 16 || protectedContent(el)) return;
  const text = el.textContent?.trim() ?? "";
  if (text.length > 600 || sensitive.test(text.slice(0, 80))) return;
  const links = Array.from(el.querySelectorAll<HTMLAnchorElement>("a[href]"));
  if (links.length > 12) return;
  const marked = el.matches(
    "[data-ad-id],[data-ad-unit],[data-ad-slot],[data-creative-id]",
  );
  const tracking =
    el.matches("[data-campaign-id]") ||
    !!el.querySelector(
      '[data-tracker-key*="ad_"],[data-ad-click],a[rel~="sponsored"]',
    );
  const tagged =
    label.test(el.getAttribute("aria-label") ?? "") ||
    Array.from(el.children).some((c) =>
      label.test(c.textContent?.trim() ?? ""),
    );
  const close = !!el.querySelector(
    'button[aria-label="关闭广告"],button[aria-label="關閉廣告"],button[aria-label="close ad" i]',
  );
  const external = links.filter(
    (a) => /^https?:$/.test(a.protocol) && a.hostname !== location.hostname,
  );
  if (!marked && !tagged && !close && !tracking && !external.length) return;
  const style = getComputedStyle(el);
  const floating = style.position === "fixed";
  if (!marked && !tagged && !close && !tracking && !floating) return;
  let score =
    Number(marked) * 60 +
    Number(tracking) * 40 +
    Number(tagged) * 45 +
    Number(close) * 50;
  if (external.length) score += external.length > 1 ? 25 : 15;
  if (floating) score += 20;
  if (Number(style.zIndex) > 1000) score += 10;
  if (
    /^(300x250|728x90|320x50|160x600|970x250)$/.test(
      parseInt(style.width) + "x" + parseInt(style.height),
    )
  )
    score += 10;
  if (
    (marked || tagged || tracking) &&
    el.previousElementSibling?.localName === el.localName &&
    el.nextElementSibling?.localName === el.localName
  )
    score += 10;
  if (text.length > 240) score -= 50;
  const pattern = patternFor(el);
  score -= Math.min(60, (feedback[pattern] ?? 0) * 25);
  return { score, source: external[0]?.hostname || sourceHost(el) };
}
