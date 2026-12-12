# 10: 现场缺陷修复轮（闪行 / 编号复用 / 冷启动入口）＋ 审查整改

**What to build:** 修掉 2026-12-11 用户现场报告的三个缺陷，并处理同轮代码审查里可修的规范/规格问题。

**Blocked by:** 03、06、07、08

**Status:** ready-for-agent

- [x] 创建侧边聊天时聊天区不再闪出一个临时会话：fork 的 `projectList` 早于 `onCreated`，客户端另用「fork 前会话 id 基线」在列表渲染的第一帧就排除新出现的会话；`onCreated` 之后由待登记集合与登记快照接管（`beginSideChatFork` / `pendingSideChats`）
- [x] 编号改为复用：父会话当前未被占用的最小正整数。关闭全部侧聊后新开一个显示「侧边聊天 1」，不再从旧高水位继续；旧文件里的 `counters` 读取时忽略、下一次写入删除
- [x] 冷启动/重启后侧聊入口仍在：侧边栏标签注册表、导航面与资源服务改用 `ctx.inject` 等待到位，不再在 apply 时 `ctx.get` 一次（冷启动时它们可能晚于本插件）；30s 后服务仍缺失才告警（构建没有侧边栏的组合）
- [x] 死链页的「关闭标签页」不再弹删除确认：先抑制关闭钩子，再在后台清残留登记（只对 provider 明确回答「无此会话」的情况）；批量关闭确认正文列出各侧聊名字
- [x] 预填交接按关闭丢弃（`dropSideChatPrefill`）；登记失败且清理失败时用 `SideChatOrphanError` 让入口直接显示「会作为普通会话出现」，不再被随后的通用提示覆盖；`discardSideChat` 不再把 409 当成已删除
- [x] 级联数量计算改用 `sideChatChildIds(...).length`；级联提示文案只保留一份（`src/client/side-chat/copy.ts`），`chatManager` 字典键统一为 `sideChat.cascadeNote`
- [x] 状态拉取的旧快照不再覆盖新快照（护住待登记隐藏不被回滚；归档遮罩共用同一拉取序号，不会因旧答案提前释放）
- [x] 术语：新增文档与 spec/tickets 里的「右栏 / 右侧栏」统一为「侧边栏」（GLOSSARY 的 Avoid 清单保留）
- [x] 探针整改：`accept21` 顺序断言改 `startsWith`；`accept22` 补 `DSH_HOME` 硬闸；`accept25` 用 `DSH_BIN` 且收尾按钮按「删除会话」前缀匹配；`accept27` 补登记序号 1/2/3；`accept19` 补创建瞬间闪行观察；新增 `accept29-side-chat-boot`（带旧 `counters` 的夹具 11 条、干净夹具 10 条，均已在本机跑绿）
- [x] 验收陈述按事实改正：07 的归档往返不写成「有探针」；09 的「全部探针全绿」改为已跑绿集合 + 未重跑集合；05 的引用 DOM 断言改为探针实际断言的引用标记
- [x] `npm run verify` 全绿（102 tests）；`node scripts/fork-diff.mjs` 按锚定 `5badb15` 重生成（`_summary.txt`：13 identical / 9 divergent / 0 removed / **19** fork-only，新增 `side-chat/copy.ts`）；`accept29` 在一次性 `$DSH_HOME` 副本 + rc.5 隔离宿主上全绿（带旧 `counters` 的夹具 11 条、另一个夹具 10 条）、零 console 错误

**交付：** 编号复用重构（`src/shared/side-chat.ts` 去掉 `counters`，`test/side-chat.test.mjs` 决策表、`test/side-chat-route.test.mjs` 新增「关闭后复用」）；客户端隐藏/冷启动/关闭/预填/提示修复（`src/client/index.ts`、`side-chat/state.ts`、`delete.ts`、`SideChatTab.tsx`、`WorkspaceBrowser.tsx`、`chat-runtime.ts`、`copy.ts`）；spec 增补用户故事 34/35、可见性（fork 前基线与待登记集合）与注入决策；探针与文档同步。验证命令：`npm run verify`，以及 `ACCEPT_SESSION_ID=… DSH_HOME=<一次性副本> node .scratch/accept29-side-chat-boot.mjs <带 token 的 URL>`（夹具 home 若带旧 `counters` 会多跑一条“写入即删除”，否则 10 条）。
