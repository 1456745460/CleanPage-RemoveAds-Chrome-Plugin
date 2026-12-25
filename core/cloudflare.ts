export const challengeTiming = "cf-mitigated-challenge";
export const challengeFrames = [
  "*://challenges.cloudflare.com/*",
  "*://*/cdn-cgi/challenge-platform/*",
];

export function isChallengeFrame(frame: HTMLIFrameElement) {
  if (!frame.src || !URL.canParse(frame.src)) return false;
  const url = new URL(frame.src);
  return (
    url.hostname === "challenges.cloudflare.com" ||
    url.pathname.startsWith("/cdn-cgi/challenge-platform/")
  );
}

// about:blank、srcdoc 等子页没有自己的 HTTP 响应，沿用同源宿主的判断。
function responseWindow() {
  let owner: Window = window;
  while (
    owner !== owner.parent &&
    /^(about|blob):$/.test(owner.location.protocol)
  ) {
    if (!owner.frameElement) break;
    owner = owner.parent;
  }
  return owner;
}

export function navigationTiming(owner: Window) {
  return owner.performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined;
}

export function onRegularPage<Args extends unknown[]>(
  start: (...args: Args) => void,
) {
  return (...args: Args) => {
    const owner = responseWindow();
    const navigation = navigationTiming(owner);
    if (
      navigation?.serverTiming.some((entry) => entry.name === challengeTiming)
    )
      return;

    // 旧版 Chrome 或首次安装尚未下发网络规则时，等错误页解析完再识别。
    if (navigation && [403, 429, 503].includes(navigation.responseStatus)) {
      const check = () => {
        if (
          !owner.document.querySelector(
            '#challenge-stage, #cf-challenge-running, form#challenge-form[action*="__cf_chl"], script[src*="/cdn-cgi/challenge-platform/"]',
          )
        )
          start(...args);
      };
      if (owner.document.readyState === "loading")
        owner.document.addEventListener("DOMContentLoaded", check, {
          once: true,
        });
      else check();
      return;
    }
    start(...args);
  };
}
