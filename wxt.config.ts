import { defineConfig } from "wxt";
export default defineConfig({
  outDir: "dist",
  modules: ["@wxt-dev/module-vue"],
  manifest: {
    name: "净界 · CleanPage",
    description: "过滤广告、屏蔽相似元素，按网站管理弹窗和跳转。",
    icons: { 128: "icon.png" },
    minimum_chrome_version: "123",
    permissions: [
      "storage",
      "scripting",
      "alarms",
      "declarativeNetRequest",
      "declarativeNetRequestFeedback",
      "contextMenus",
      "tabs",
      "webNavigation",
    ],
    host_permissions: ["http://*/*", "https://*/*"],
    commands: {
      pick: {
        suggested_key: { default: "Alt+Shift+E" },
        description: "选择元素",
      },
      review: {
        suggested_key: { default: "Alt+Shift+R" },
        description: "查看已屏蔽元素",
      },
      undo: {
        suggested_key: { default: "Alt+Shift+Z" },
        description: "撤销上次屏蔽",
      },
    },
  },
});
