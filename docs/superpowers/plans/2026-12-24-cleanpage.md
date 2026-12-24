# 净界实施计划

依据本轮确认的 D/C/C 方案。Chrome MV3，WXT、TypeScript、Vue，配置与历史仅存本机。空目录无 Git，直接在当前项目内分模块验证。

### Task 1: 页面交互
- [x] tests/fingerprint.test.ts 先复现随机 ID，验证保留优先和相似匹配。core/fingerprint.ts、entrypoints/content.ts 实现激进指纹、增量隐藏、框选、恢复和可选悬浮球。npm test。
### Task 2: 网络与跳转
- [x] tests/core.test.ts 验证异常订阅、24 小时边界及点击意图。core/filters.ts、entrypoints/background.ts 和 entrypoints/navigation.content.ts 实现双订阅，失败沿用缓存，分站导航控制与消息分发。npm test。
### Task 3: 管理和验收
- [x] entrypoints/popup 和 entrypoints/options 共用 Vue 设置。tests/browser.mjs 加载构建目录，验证拦截、恢复及订阅。npm run check、npm run build、npm run e2e。
