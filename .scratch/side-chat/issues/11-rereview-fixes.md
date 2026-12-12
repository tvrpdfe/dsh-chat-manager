# 11: 复审整改轮（自指登记 / 级联顺序 / 地址与陈述）＋ 主缝重跑

**What to build:** 处理 2026-12-12 对未提交侧聊功能的两轴复审（Standards / Spec）里建议修复的问题，并在隔离 rc.5 宿主上重跑主缝探针、更新 README 截图。

**Blocked by:** 03、06、07、09

**Status:** ready-for-agent

- [x] 登记校验拒绝「子会话 = 父会话」的自指登记（新增 `child-is-parent` 拒绝原因；路由回 400，不落盘）。自指会让删除级联把同一 id 当成自己的子会话重入删除路由，永远删不掉；级联读取登记时也过滤自指条目，防御手工改坏的文件
- [x] 级联删除在活动闸门之前先对全部子会话做只读工件解析（含 POSIX 活体拒绝）：原先子会话的 POSIX 拒绝要等它自己的删除路由才发生，此时父级闸门已经把子会话的回合停掉了，白停一次。解析逻辑抽成 `resolveDeleteArtifact` 复用
- [x] 删掉 `chat-runtime.ts` 里未使用的 `SideChatEntry` 类型导入
- [x] 修正启动页地址的表述：平台 `pageAddress(kind)` 是 `sidebar://<kind>`（不带 id），`canOpen` 用等值判断而不是前缀；`address.ts` / `definition.ts` / `SideChatTab.tsx` / `docs/agents/side-chat.md` 同步
- [x] spec 补三处实现事实：自指登记被拒（§宿主登记）、失败页关闭不弹确认（§侧边栏面板）、设置页归档行标注级联（§关闭、删除与级联）；Testing Decisions 第 4 条改为可执行的离线检查（纯函数接线 + 探针目录清单），不再要求一次真实模型回合
- [x] ticket 02 的「并发登记」改为 `Promise.all` 同时发起并断言两条落盘、序号不同；「首条提示词指向父文件夹」的验收改为纯函数决策表 + `accept29` 目录清单证据。ticket 06 的「点名该侧聊」改为实际文案（单目标不点名，批量列名字）
- [x] `test/side-chat.test.mjs` 新增自指拒绝与 `chatFolderStateFor` 接线断言；`test/side-chat-route.test.mjs` 新增自指登记 400、自指登记的手改文件仍可删除、两个宿主同时登记
- [x] `accept29` 增加「创建侧聊前后聊天根目录清单不变」（不新建文件夹、根目录无散落文件）；`accept25` 的 profile 改为 `DSH_PROFILE`（默认 `cmtest`），可在一次性 home 里跑任意已装插件 profile
- [x] `npm run verify` 全绿（105 tests）；`node scripts/fork-diff.mjs` 按锚定 `5badb15` 重生成（13 identical / 9 divergent / 0 removed / 19 fork-only）
- [x] 主缝探针在一次性 `$DSH_HOME` 副本 + rc.5 隔离宿主上重跑（每探针一份 home 副本、同一夹具聊天根）：`accept19`（30 条，补建了它写死的 `只回复数字` 夹具）、`accept27`（12 条）、`accept29`（10 条，含新增的聊天根清单断言）全绿；`accept21` 24/28、`accept22` 7/10、`accept26` 10/12、`accept28` 8/10 仍有红，逐条核对后都是**合成夹具/时序假设**不是产品回归：引用块的 `>` 文本表示、合成会话不在工作区路径下导致工作区行不可见、mock 回复太快看不到「停止生成」、批量关闭只关掉一个却按两个断言、级联提示在「取消批量关闭后立刻删父会话」的旧快照窗口里读不到。红项与证据记在 `docs/agents/probes.md`，不宣称全绿
- [x] README 用本轮真机截图替换全部配图（会话栏、侧边聊天卡片、侧聊面板、删除确认、已归档会话），并补「编号复用」「归档行标注级联」的说明

**交付：** 宿主侧 `src/shared/side-chat.ts`（自指拒绝）、`src/index.ts`（路由拒绝文案、`resolveDeleteArtifact`、级联预检与自指过滤）；客户端地址注释与 `canOpen` 等值判断；测试与 spec/tickets/docs 同步；`docs/pictures/` 五张新图。验证：`npm run verify`、`node scripts/fork-diff.mjs`、探针（见 `docs/agents/probes.md` 的 0.2.2-rc.5 记录）。
