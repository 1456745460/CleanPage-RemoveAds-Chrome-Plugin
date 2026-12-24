<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import {
  ShieldCheck,
  SlidersHorizontal,
  Globe,
  Search,
  ChevronDown,
  ScanLine,
  History,
  RefreshCw,
  Archive,
  Trash2,
  Download,
  Upload,
  ArrowUpRight,
} from "lucide-vue-next";
import { extras } from "../../core/filters";
import { suggestions } from "../../core/learning";
import {
  adLevels,
  levels,
  siteFor,
  type Rule,
  checkConfig,
} from "../../core/model";
import {
  config,
  logs,
  load,
  run,
  patch,
  error,
  busy,
  status,
  watchState,
  labels,
  time,
  set,
} from "../../ui/state";
const pages = {
  general: ["防护设置", SlidersHorizontal],
  sites: ["网站管理", Globe],
  rules: ["自定义规则", ScanLine],
  logs: ["拦截记录", History],
  feeds: ["规则订阅", RefreshCw],
  backup: ["备份与恢复", Archive],
} as const;
const page = ref<keyof typeof pages>("general");
function route() {
  const key = location.hash.slice(1) as keyof typeof pages;
  page.value = Object.hasOwn(pages, key) ? key : "general";
}
route();
window.addEventListener("hashchange", route);
onMounted(async () => {
  try {
    await load();
    watchState();
  } catch (e) {
    error.value = String(e);
  }
});
const toggles = {
  network: "过滤广告网络请求",
  cosmetic: "隐藏网页广告及占位",
  navigation: "防止强制跳转与弹窗",
  video: "过滤独立视频广告并跳过已标记的广告时段",
  learning: "根据手动屏蔽和恢复记录生成本地建议",
  visual: "本地比对已选广告图片的缩略图特征",
  ball: "默认显示悬浮球",
  logging: "记录最近 200 条拦截事件",
};
const search = ref(""),
  file = ref<HTMLInputElement>(),
  notice = ref("");
const sites = computed(() =>
  Object.keys(config.value.sites).map((host) => ({
    host,
    ...siteFor(config.value, host),
  })),
);
const siteSearch = ref("");
const filteredSites = computed(() => {
  const query = siteSearch.value.trim().toLowerCase();
  return sites.value.filter(({ host }) => host.toLowerCase().includes(query));
});
const rules = computed(() =>
  sites.value
    .flatMap((s) => s.rules.map((rule) => ({ host: s.host, rule })))
    .filter((x) => (x.host + x.rule.label).includes(search.value)),
);
const proposed = computed(() => suggestions(config.value));
const subscribed = computed(() =>
  extras.filter((f) => config.value.extraFeeds.includes(f.file)),
);
async function toggleFeed(file: string) {
  const selected = new Set(config.value.extraFeeds);
  if (selected.has(file)) selected.delete(file);
  else selected.add(file);
  await set({
    extraFeeds: extras.filter((f) => selected.has(f.file)).map((f) => f.file),
  });
}
function describePattern(key: string) {
  const [tag, children, placement, host, marker] = key.split("|");
  return [
    placement === "fixed" ? "固定浮层" : "页面元素",
    tag,
    children && "包含 " + children,
    host && "来源 " + host,
    marker,
  ]
    .filter(Boolean)
    .join(" · ");
}
function toggleRule(host: string, rule: Rule) {
  void patch(
    {
      rules: siteFor(config.value, host).rules.map((r) =>
        r.id === rule.id ? { ...r, enabled: !r.enabled } : r,
      ),
    },
    host,
  );
}
function backup() {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(config.value, null, 2)], {
      type: "application/json",
    }),
  );
  link.download = "cleanpage.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
async function restore() {
  const input = file.value,
    source = input?.files?.[0];
  if (!source) return;
  try {
    const data = checkConfig(JSON.parse(await source.text()));
    if (confirm("用备份替换全部设置和规则？") && (await set(data)))
      notice.value = "已恢复备份";
  } catch {
    error.value = "文件格式有误，请选择净界导出的 JSON 备份。";
  } finally {
    input.value = "";
  }
}
function domain(url: string) {
  return new URL(url).hostname;
}
function allow(host: string, url: string) {
  return patch(
    {
      allow: [...new Set([...siteFor(config.value, host).allow, domain(url)])],
    },
    host,
  );
}
function reset(host: string) {
  if (confirm("恢复 " + host + " 的默认设置并删除本站全部自定义规则？"))
    void run("reset", { host });
}
</script>
<template>
  <div class="dashboard">
    <aside>
      <div class="brand"><ShieldCheck />净界</div>
      <nav>
        <a
          v-for="([name, icon], key) in pages"
          :key="key"
          :href="'#' + key"
          :class="{ active: page === key }"
          ><component :is="icon" />{{ name }}</a
        >
      </nav>
    </aside>
    <main>
      <h1>{{ pages[page][0] }}</h1>
      <p class="error" v-if="error">{{ error }}</p>
      <template v-if="page === 'general'">
        <section>
          <h2>全局防护</h2>
          <label v-for="(title, key) in toggles" :key="key" class="row"
            >{{ title
            }}<input
              type="checkbox"
              :checked="config[key]"
              @change="set({ [key]: !config[key] })"
          /></label>
          <label class="row"
            >默认广告过滤<select
              :value="config.adLevel"
              @change="
                set({
                  adLevel: ($event.target as HTMLSelectElement)
                    .value as typeof config.adLevel,
                })
              "
            >
              <option v-for="(label, key) in adLevels" :key="key" :value="key">
                {{ label }}
              </option>
            </select></label
          >
          <small
            >温和仅使用明确规则。智能会识别高分推广、下载浮窗和可关闭的广告拦截提示。强力也会隐藏疑似信息流推广。</small
          >
          <label class="row"
            >默认跳转防护<select
              :value="config.level"
              @change="
                set({
                  level: ($event.target as HTMLSelectElement)
                    .value as typeof config.level,
                })
              "
            >
              <option v-for="(value, key) in levels" :key="key" :value="key">
                {{ value }}
              </option>
            </select></label
          >
          <small
            >温和模式放行点击触发的未知弹窗。智能模式额外检查点击目标，强硬模式还会拦截未经允许的跨站登录或支付弹窗。</small
          >
        </section>
        <section>
          <h2>外观与操作</h2>
          <label class="row"
            >界面主题<select
              :value="config.theme"
              @change="
                set({
                  theme: ($event.target as HTMLSelectElement)
                    .value as typeof config.theme,
                })
              "
            >
              <option value="auto">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select></label
          >
          <label class="row"
            >悬浮球空闲透明度<input
              type="range"
              min="0.1"
              max="1"
              step="0.05"
              :value="config.ballOpacity"
              @change="
                set({
                  ballOpacity: Number(
                    ($event.target as HTMLInputElement).value,
                  ),
                })
              "
          /></label>
          <div class="row">
            默认快捷键<small>Alt + Shift + E 选择　R 查看　Z 撤销</small>
          </div>
        </section></template
      >
      <template v-if="page === 'feeds'"
        ><section>
          <div class="row">
            <h2>每日自动更新</h2>
            <button class="primary" :disabled="busy" @click="run('sync')">
              <RefreshCw />{{ busy ? "正在检查…" : "立即更新" }}
            </button>
          </div>
          <p>
            每 24 小时检查一次。错过更新时，Chrome
            启动后补查。失败后保留可用版本并按小时重试。
          </p>
          <p v-if="status?.error" class="error">
            {{ time(status.attempt || 0) }} · {{ status.error }}
          </p>
          <div class="row">
            上次成功更新<strong>{{ time(status?.updated || 0) }}</strong>
          </div>
          <div
            class="row"
            v-for="(name, i) in [
              'EasyList',
              'EasyList China',
              ...subscribed.map((f) => f.title),
            ]"
            :key="name"
          >
            {{ name }}<small>{{ status?.versions[i] }}</small>
          </div>
          <div class="row">
            网络域名规则<b>{{ status?.domains.toLocaleString() }}</b>
          </div>
          <div class="row">
            网址和资源条件<b>{{ status?.requests?.toLocaleString() }}</b>
          </div>
          <small v-if="status?.skipped"
            >受浏览器配额限制，跳过 {{ status.skipped }} 条拦截规则。</small
          >
          <div class="row">
            元素隐藏规则<b>{{ status?.selectors.toLocaleString() }}</b>
          </div>
          <small
            >仅加载支持的域名、选择器与例外语法。个人屏蔽和保留规则独立保存。
            <a href="feeds/NOTICE.txt" target="_blank">订阅来源与许可</a></small
          >
        </section>
        <section>
          <h2>可选订阅</h2>
          <p>变更后立即下载并合并去重。更新失败时继续使用原有订阅。</p>
          <label class="row" v-for="feed in extras" :key="feed.file"
            >{{ feed.title }}
            <input
              type="checkbox"
              :checked="config.extraFeeds.includes(feed.file)"
              :disabled="busy"
              @click.prevent="toggleFeed(feed.file)"
          /></label></section
      ></template>
      <template v-if="page === 'rules'"
        ><section v-if="config.learning || config.approved.length">
          <h2>跨站规则</h2>
          <p v-if="!proposed.length && !config.approved.length">
            在三个网站手动屏蔽相同特征的元素后，可在这里确认是否应用到其他网站。
          </p>
          <div class="row" v-for="item in proposed" :key="item.pattern">
            <div>
              {{ item.hosts.length }} 个网站 · {{ item.hosts.join("、")
              }}<small>{{ describePattern(item.pattern) }}</small>
            </div>
            <button
              class="primary"
              @click="set({ approved: [...config.approved, item.pattern] })"
            >
              启用跨站规则
            </button>
            <button
              @click="set({ dismissed: [...config.dismissed, item.pattern] })"
            >
              忽略
            </button>
          </div>
          <div v-for="key in config.approved" :key="key" class="row">
            <div>
              {{ describePattern(key)
              }}<small>{{ config.learning ? "跨站生效" : "已暂停" }}</small>
            </div>
            <button
              @click="
                set({
                  approved: config.approved.filter((k) => k !== key),
                  dismissed: [...config.dismissed, key],
                })
              "
            >
              删除跨站规则
            </button>
          </div>
          <button
            v-if="
              config.dismissed.length || Object.keys(config.feedback).length
            "
            @click="set({ dismissed: [], feedback: {} })"
          >
            清除忽略和误拦反馈
          </button>
        </section>
        <input type="search" v-model="search" placeholder="搜索网站或规则" />
        <section>
          <p v-if="!rules.length">
            没有匹配的规则。在网页上右键选择净界，即可添加屏蔽规则。
          </p>
          <div class="row" v-for="{ host, rule } in rules" :key="rule.id">
            <div>
              {{ rule.label }}<small>{{ host }}</small>
            </div>
            <input
              type="checkbox"
              :checked="rule.enabled"
              aria-label="启用规则"
              @change="toggleRule(host, rule)"
            /><button
              title="删除规则"
              @click="run('remove', { host, id: rule.id })"
            >
              <Trash2 />
            </button>
          </div></section
      ></template>
      <template v-if="page === 'sites'">
        <div class="site-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            v-model="siteSearch"
            aria-label="搜索域名"
            placeholder="搜索域名"
          />
        </div>
        <section v-if="!sites.length">
          在插件面板为网站设置独立防护后，可在这里管理。
        </section>
        <section v-else-if="!filteredSites.length" role="status">
          没有匹配的网站
        </section>
        <section v-else class="site-list">
          <details v-for="s in filteredSites" :key="s.host">
            <summary>{{ s.host }}<ChevronDown aria-hidden="true" /></summary>
            <label class="row"
              >启用防护<input
                type="checkbox"
                :checked="s.enabled"
                @change="patch({ enabled: !s.enabled }, s.host)" /></label
            ><label class="row">
              禁止本站新标签页（刷新后生效）
              <input
                type="checkbox"
                :checked="s.noNewTabs"
                :disabled="!s.enabled || !config.navigation"
                @change="patch({ noNewTabs: !s.noNewTabs }, s.host)"
              /> </label
            ><label class="row"
              >悬浮球<input
                type="checkbox"
                :checked="s.ball"
                @change="patch({ ball: !s.ball }, s.host)"
            /></label>
            <div class="row">
              <label :for="'level-' + s.host">广告过滤</label>
              <select
                :id="'level-' + s.host"
                :value="config.sites[s.host]?.adLevel ?? ''"
                @change="
                  run('adLevel', {
                    host: s.host,
                    value: ($event.target as HTMLSelectElement).value,
                  })
                "
              >
                <option value="">
                  跟随全局 · {{ adLevels[config.adLevel] }}
                </option>
                <option
                  v-for="(label, key) in adLevels"
                  :key="key"
                  :value="key"
                >
                  {{ label }}
                </option>
              </select>
            </div>
            <div class="row">
              跳转防护
              <div class="segment">
                <button
                  v-for="(value, key) in levels"
                  :key="key"
                  :class="{ active: s.level === key }"
                  @click="patch({ level: key }, s.host)"
                >
                  {{ value }}
                </button>
              </div>
            </div>
            <div class="row" v-for="domain in s.allow" :key="domain">
              允许跳转至 {{ domain
              }}<button
                @click="
                  patch({ allow: s.allow.filter((h) => h !== domain) }, s.host)
                "
              >
                移除
              </button>
            </div>
            <button class="site-reset" @click="reset(s.host)">恢复默认</button>
          </details>
        </section>
      </template>
      <template v-if="page === 'logs'"
        ><div class="row">
          <small>仅在当前浏览器会话保留最近 200 条记录</small
          ><button @click="run('clear')">清空</button>
        </div>
        <section>
          <p v-if="!logs.length">暂无拦截记录</p>
          <div class="row" v-for="(log, i) in logs" :key="i">
            <div>
              {{ labels[log.kind] }} · {{ log.reason }} × {{ log.count
              }}<small>{{ log.host }} · {{ time(log.time) }}</small
              ><small v-if="log.url">{{ domain(log.url) }}</small>
            </div>
            <template v-if="log.url"
              ><a :href="log.url" target="_blank" rel="noreferrer"
                >打开一次<ArrowUpRight /></a
              ><button @click="allow(log.host, log.url)">
                始终允许
              </button></template
            >
          </div>
        </section></template
      >
      <section v-if="page === 'backup'">
        <h2>本地备份</h2>
        <p>备份包含全局偏好、网站设置、屏蔽与保留规则。导入会替换当前配置。</p>
        <div class="tools">
          <button class="primary" @click="backup"><Download />导出 JSON</button
          ><button @click="file?.click()"><Upload />导入备份</button
          ><input
            hidden
            ref="file"
            type="file"
            accept="application/json"
            @change="restore"
          />
        </div>
        <p>{{ notice }}</p>
      </section>
    </main>
  </div>
</template>
