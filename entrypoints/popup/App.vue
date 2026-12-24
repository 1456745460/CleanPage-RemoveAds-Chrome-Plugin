<script setup lang="ts">
import { computed, onMounted } from "vue";
import {
  ShieldCheck,
  Settings2,
  Power,
  ScanLine,
  Undo2,
  Eye,
  ChevronRight,
  ExternalLink,
} from "lucide-vue-next";
import { suggestions } from "../../core/learning";
import { adLevels, levels } from "../../core/model";
import {
  host,
  site,
  tab,
  load,
  run,
  patch,
  logs,
  error,
  start,
  watchState,
  labels,
  config,
  temporary,
} from "../../ui/state";
onMounted(async () => {
  try {
    const [current] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    tab.value = current?.id ?? -1;
    if (current?.url?.startsWith("http"))
      host.value = new URL(current.url).hostname;
    await load();
    watchState();
  } catch (e) {
    error.value = String(e);
  }
});
const suggested = computed(() => suggestions(config.value).length);
const currentLogs = computed(() =>
  logs.value.filter((l) => l.tab === tab.value && l.time >= start.value),
);
const pending = computed(() => currentLogs.value.find((l) => l.url));
async function act(action: string) {
  if (await run("action", { action })) window.close();
}
async function toggleTemporary() {
  if (await run("temporary", { enabled: !temporary.value })) {
    await chrome.tabs.reload(tab.value);
    window.close();
  }
}
function openOnce(url: string) {
  void chrome.tabs.create({ url });
}
function domain(url: string) {
  return new URL(url).hostname;
}
function options(section = "general") {
  chrome.tabs.create({
    url: chrome.runtime.getURL("options.html") + "#" + section,
  });
}
</script>
<template>
  <main class="popup">
    <header>
      <div class="brand"><ShieldCheck />净界</div>
      <button title="防护设置" @click="options()"><Settings2 /></button>
    </header>
    <div class="hero" :class="{ off: !site.enabled || !host || temporary }">
      <div>
        <small>{{ host || "当前页面" }}</small>
        <h1>
          {{
            !host
              ? "仅支持普通网页"
              : temporary
                ? "本标签页已临时放行"
                : site.enabled
                  ? "本站防护已开启"
                  : "本站防护已暂停"
          }}
        </h1>
      </div>
      <button
        :disabled="!host"
        title="切换本站防护"
        @click="patch({ enabled: !site.enabled })"
      >
        <Power />
      </button>
    </div>
    <div class="stats" v-if="config.logging">
      <div v-for="(label, key) in labels" :key="key">
        <b>{{
          currentLogs
            .filter((l) => l.kind === key)
            .reduce((sum, l) => sum + l.count, 0)
        }}</b><small>{{ label }}拦截</small>
      </div>
    </div>
    <template v-if="host"
      ><div class="row">
        <label for="adLevel"><strong>广告过滤</strong></label>
        <select
          id="adLevel"
          :value="config.sites[host]?.adLevel ?? ''"
          @change="
            run('adLevel', {
              value: ($event.target as HTMLSelectElement).value,
            })
          "
        >
          <option value="">跟随全局 · {{ adLevels[config.adLevel] }}</option>
          <option v-for="(label, key) in adLevels" :key="key" :value="key">
            {{ label }}
          </option>
        </select>
      </div>
      <div class="row">
        <strong>跳转防护</strong>
        <div class="segment">
          <button
            v-for="(label, key) in levels"
            :key="key"
            :class="{ active: key === site.level }"
            @click="patch({ level: key })"
          >
            {{ label }}
          </button>
        </div>
      </div>
      <label class="row">
        <span>禁止本站新标签页<small>包括正常弹窗，刷新网页后生效</small></span>
        <input
          type="checkbox"
          :checked="site.noNewTabs"
          :disabled="!site.enabled || !config.navigation"
          @change="patch({ noNewTabs: !site.noNewTabs })"
        />
      </label>
      <label class="row"
        >本站悬浮球<input
          type="checkbox"
          :checked="site.ball"
          @change="patch({ ball: !site.ball })"
      /></label>
      <div v-if="pending?.url" class="row">
        <small>{{ domain(pending.url) }}</small><button
          @click="openOnce(pending.url)"
        >
          打开一次<ExternalLink />
        </button>
      </div>
      <button
        class="primary wide"
        :disabled="!site.enabled"
        @click="act('pick')"
      >
        <ScanLine />选择元素屏蔽
      </button>
      <div class="tools">
        <button @click="act('review')"><Eye />查看已屏蔽</button
        ><button @click="act('undo')"><Undo2 />撤销屏蔽</button>
      </div></template
    >
    <button
      v-if="host && (site.enabled || temporary)"
      class="wide link"
      @click="toggleTemporary"
    >
      {{ temporary ? "恢复本标签页防护并刷新" : "临时放行本标签页并刷新" }}
    </button>
    <button class="wide link" @click="options('rules')">
      自定义规则
      <small>{{
        suggested ? suggested + " 条跨站建议" : site.rules.length
      }}</small><ChevronRight />
    </button>
    <button class="wide link" @click="options('logs')">
      最近拦截记录<ChevronRight />
    </button>
    <p class="error" v-if="error">{{ error }}</p>
  </main>
</template>
