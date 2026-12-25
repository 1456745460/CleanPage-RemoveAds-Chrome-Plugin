import { challengeFrames } from "../core/cloudflare";
import { onContentPage } from "../core/content-runtime";
import { createFilter } from "../core/filter-page";
import { createPicker } from "../core/picker";

export default defineContentScript({
  matches: ["*://*/*"],
  excludeMatches: challengeFrames,
  runAt: "document_end",
  allFrames: true,
  matchOriginAsFallback: true,
  main: onContentPage((runtime) => {
    if (!document.body || !document.head) return;
    const filter = createFilter(runtime);
    const picker =
      window === window.top ? createPicker(filter, runtime) : undefined;
    void runtime.send({ type: "style" });
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      const page = await runtime.send({ type: "page" });
      if (!page?.site || revision !== current) return;
      filter.refresh(page.site, page.selectors, page);
      picker?.update(page.site, page.ballOpacity, page);
    }
    runtime.listen((action) => {
      if (action === "refresh") void refresh();
      else picker?.action(action);
    });
    void refresh();
  }),
});
