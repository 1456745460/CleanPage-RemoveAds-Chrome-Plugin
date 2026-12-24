import { ref, computed } from "vue";
import {
  defaults,
  siteFor,
  type Config,
  type Site,
  type LogEntry,
  type Status,
} from "../core/model";
export const host = ref(""),
  tab = ref(-1),
  config = ref(defaults),
  logs = ref<LogEntry[]>([]),
  status = ref<Status>(),
  start = ref(0),
  error = ref(""),
  busy = ref(false),
  temporary = ref(false);
export const site = computed(() => siteFor(config.value, host.value));
export async function call(type: string, params: object = {}) {
  const response = await chrome.runtime.sendMessage({
    type,
    host: host.value,
    tab: tab.value,
    ...params,
  });
  if (response?.error) throw Error(response.error);
  return response;
}
export async function load() {
  const state = await call("state");
  config.value = state.config;
  temporary.value = state.temporary;
  logs.value = state.logs;
  status.value = state.status;
  start.value = state.start;
  document.documentElement.dataset.theme = state.config.theme;
}
export async function run(type: string, params: object = {}) {
  busy.value = true;
  error.value = "";
  try {
    await call(type, params);
    await load();
    return true;
  } catch (e) {
    error.value = String(e);
    return false;
  } finally {
    busy.value = false;
  }
}
export const patch = (patch: Partial<Site>, name = host.value) =>
  run("patch", { host: name, patch });
export const set = (patch: Partial<Config>) => run("config", { patch });
export const time = (t: number) =>
  t ? new Date(t).toLocaleString("zh-CN", { hour12: false }) : "随包版本";
export const labels = { navigation: "跳转", element: "元素", network: "网络" };
export function watchState() {
  let timer = 0;
  chrome.storage.onChanged.addListener(() => {
    clearTimeout(timer);
    timer = window.setTimeout(load, 180);
  });
}
