import { challengeFrames, onRegularPage } from "../core/cloudflare";
import { createFilter } from "../core/filter-page";
import { createPicker } from "../core/picker";

export default defineContentScript({
  matches: ["*://*/*"],
  excludeMatches: challengeFrames,
  runAt: "document_end",
  allFrames: true,
  matchOriginAsFallback: true,
  main: onRegularPage(() => {
    if (!document.body || !document.head) return;
    const filter = createFilter();
    const picker = window === window.top ? createPicker(filter) : undefined;
    void chrome.runtime.sendMessage({ type: "style" }).catch(() => {});
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      const page = await chrome.runtime.sendMessage({ type: "page" });
      if (!page?.site || revision !== current) return;
      filter.refresh(page.site, page.selectors, page);
      picker?.update(page.site, page.ballOpacity, page);
    }
    chrome.runtime.onMessage.addListener(({ action }) => {
      if (action === "refresh") void refresh();
      else picker?.action(action);
    });
    void refresh();
  }),
});
