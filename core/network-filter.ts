import { validHost } from "./model";

type Condition = chrome.declarativeNetRequest.RuleCondition;
type Resource = NonNullable<Condition["resourceTypes"]>[number];
export type RequestRule = { allow: boolean; condition: Condition };
const resources: Record<string, Resource> = {
  script: "script",
  image: "image",
  media: "media",
  stylesheet: "stylesheet",
  font: "font",
  object: "object",
  xmlhttprequest: "xmlhttprequest",
  xhr: "xmlhttprequest",
  subdocument: "sub_frame",
  websocket: "websocket",
  ping: "ping",
  other: "other",
};

// 只有完整保留请求条件才生成规则。忽略未知修饰符会意外扩大拦截或放行范围。
export function parseRequest(line: string): RequestRule | undefined {
  const allow = line.startsWith("@@");
  const [pattern = "", options = "", ...rest] = (
    allow ? line.slice(2) : line
  ).split("$");
  if (
    rest.length ||
    pattern.length > 1024 ||
    /[^!-~]|#|\\/.test(pattern) ||
    pattern === "*" ||
    pattern === "||" ||
    pattern.startsWith("||*") ||
    (pattern.startsWith("/") && pattern.endsWith("/")) ||
    pattern.startsWith("||^")
  )
    return;
  const condition: Condition = {};
  if (pattern) condition.urlFilter = pattern;
  const include = new Set<Resource>(),
    exclude = new Set<Resource>();
  for (const option of options ? options.split(",") : []) {
    if (option === "third-party" || option === "~third-party") {
      if (condition.domainType) return;
      condition.domainType =
        option === "third-party" ? "thirdParty" : "firstParty";
    } else if (option.startsWith("domain=")) {
      if (condition.initiatorDomains || condition.excludedInitiatorDomains)
        return;
      for (const item of option.slice(7).split("|")) {
        const negative = item.startsWith("~");
        const host = negative ? item.slice(1) : item;
        if (!validHost(host)) return;
        const field = negative
          ? "excludedInitiatorDomains"
          : "initiatorDomains";
        (condition[field] ??= []).push(host);
      }
    } else if (option === "match-case")
      condition.isUrlFilterCaseSensitive = true;
    else {
      const negative = option.startsWith("~");
      const name = negative ? option.slice(1) : option;
      if (!Object.hasOwn(resources, name)) return;
      (negative ? exclude : include).add(resources[name]!);
    }
  }
  if (!pattern && !condition.initiatorDomains?.length) return;
  if (include.size) {
    condition.resourceTypes = [...include].filter((x) => !exclude.has(x));
    if (!condition.resourceTypes.length) return;
  } else if (exclude.size)
    condition.excludedResourceTypes = ["main_frame", ...exclude];
  return { allow, condition };
}
