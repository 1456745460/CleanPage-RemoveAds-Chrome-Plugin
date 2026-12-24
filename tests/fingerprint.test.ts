import { expect, it } from "vitest";
import { matchRule } from "../core/fingerprint";
import type { Rule } from "../core/model";

const data = {
  tag: "div",
  id: "slot-17291",
  classes: "tile promo",
  parent: "aside",
  path: "aside>div:2",
  shape: "img",
  host: "ads.test",
};
const hide: Rule = {
  kind: "hide",
  data,
  id: "a",
  label: "推广",
  enabled: true,
};

it("广告 ID 和位置变化后仍匹配", () => {
  const moved = { ...data, id: "slot-90352", path: "aside>div:3" };
  expect(matchRule(moved, [hide])).toBe(hide);
});

it("保留规则优先，停用后恢复原规则", () => {
  const keep: Rule = { ...hide, kind: "keep", id: "b" };
  expect(matchRule(data, [hide, keep])).toBe(keep);
  expect(matchRule(data, [{ ...keep, enabled: false }, hide])).toBe(hide);
});

it("同类允许不同位置并排除仅有布局相似的正文", () => {
  const similar = { ...hide, data: { ...data, similar: "1" } };
  const other = { ...data, id: "abc", path: "aside>div:1" };
  expect(matchRule(other, [similar])).toBe(similar);
  expect(
    matchRule({ ...other, classes: "tile article", host: "news.test" }, [
      similar,
    ]),
  ).toBeUndefined();
});

it("精确隐藏不追踪变化的标识，空特征不得匹配所有同标签", () => {
  expect(
    matchRule({ ...data, id: "news" }, [{ ...hide, kind: "exact" }]),
  ).toBeUndefined();
  expect(
    matchRule({ tag: "div" }, [{ ...hide, data: { tag: "div" } }]),
  ).toBeUndefined();
});
