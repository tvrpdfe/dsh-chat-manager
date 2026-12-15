# 客户端分叉（ui-workspace）

触发：改 `src/client/` 的组件、CSS 或槽契约；同步上游 ui-workspace；重跑 `.scratch/std-fork-diffs/`；给会话菜单/行动作接线新的槽条目。

`src/client/` 是从 DSH 源码检出的 ui-workspace 客户端源码拷贝后做插件改动的 TS/TSX 分叉，视觉与交互须与内置一致。

## 锚与规模

**当前锚定上游 commit `5badb15`（dsh 0.2.1-alpha.1），运行时兼容桌面端 0.2.2-rc.5 起（已实测 0.3.0-rc.2）**：上游 22 个文件中 **13 个逐字节一致、9 个带插件增量**；插件自有文件 19 个（侧边聊天新增 `session-actions/NewSideChat.tsx` 与 `side-chat/` 下 12 个，含本轮新增的 `copy.ts`）。`.scratch/std-fork-diffs/` 已按锚定提交重新生成：它逐文件记录**上游那 22 个**文件（9 个非空 = 插件增量，13 个空 = 逐字节一致），**插件自有文件只在 `_summary.txt` 里计数（当前 19 个）、不落 diff**（脚本本来就没有上游对照物可比）。它不会自动跟随分叉，改完 `src/client/` 后要重跑一次。

上游 0.2.x 把会话动作**外置成槽条目**（`sidebar.workspaces.session.menu.item` / `sidebar.workspaces.session.row.action`，实现见 `session-actions/`），并新增 `pin-order.ts`、`shortcuts.ts`、`rows/AnimatedRows.tsx`——这些都必须原样签入。

## 同步步骤

1. 把上游 `F:\workdir\deepseek-harness\packages\client\ui-workspace\src\client\` **整体重新签入** `src/client/`。
2. 按下表逐项重施插件增量。
3. 用 `node scripts/fork-diff.mjs` 复核（见下文「对照记录」）。

## 插件增量表

| 文件 | 插件改动 |
| --- | --- |
| `rows/WorkspaceBrowser.tsx` | 导出 `SEARCH_DEBOUNCE_MS` / `SEARCH_QUERY_MAX_CODE_UNITS` / `sanitizeSearchQuery`；聊天区状态（chat root、墓碑、`excludedSessionIds`、`setChatRuntimeSnapshot`）；工作区/聊天分栏（`.split`/`.pane`/`.divider` + 指针拖拽，按 padded content box 与 divider 预留 80px 夹取）；根节点接 `useFillHeight` 并把量出的剩余高度写成行内 `height`；`SessionTree`/`FlatList`/`SearchResults` 透传 `excludedSessionIds`；侧聊隐藏集合 = 登记 ∪ 待登记 ∪ **fork 前会话基线之外的新会话**（fork 的 `projectList` 早于 `onCreated`，只在 pending 状态上过滤仍会闪一帧） |
| `rows/WorkspaceBrowser.module.css` | 文件末尾追加插件类（`.chatSection`、`.chatList`、`.split`、`.pane`、`.divider`、`.archived*`）；`.root:not(.rail) { flex:none; max-height:100cqh }`；`.chatList` 独立滚动座位与 `@container scroll-state(scrollable: bottom) { .chatList { overflow-y:hidden } }` |
| `tree.ts` | `groupByWorkspace` / `deriveGroups` / `deriveFlat` 新增 `excludedSessionIds` 参数（聊天会话与墓碑不得进入工作区区域） |
| `contract/slots.ts` | 注入面扩展：`hooks.chat`、`chatSearch`、`startChat`，以及 `DeleteSessionInjected` / `SideChatMenuItemInjected` / `SessionDeleteConfirm{Request,Injected,Props}`（后者含 409 之后的第二段确认 `hooks.deleteBusyRequest` / `settleSessionDeleteBusy` / `stopAndDeleteSession`；请求体另带 `sideChatCount`，确认框据此追加级联提示；`RowToast` 增 `sideChatFailed`）；第三处 directory-flow hole `workspace.picker.directoryFlow` 与 `SlotFactoryMap['workspace.picker']`（rc5 前移，见下） |
| `locales.ts` | 追加 `menu.deleteSession`、`delete.session*`、`delete.busy.*`（zh/en 各 5 键，第二段确认）、`chat.*`，以及侧边聊天的 `sideChat.*`（标题/编号、guide 文案、banner、创建/失败/死链页、引用两颗按钮、行菜单项、删除确认与级联提示；zh/en 同步） |
| `navigation.ts` | `UiWorkspace.installChatRouting` + `ChatRoutingGuards`（无参 `startSession` 在聊天焦点/无焦点时路由到新聊天）；`UiWorkspace.forgetSession`（删除成功后关闭指向该会话的主视图，判定用私有 `mainReference`，与归档路径的 `clearMain` 同一处理）；`replaceMain` 的 `mainView` 引用带 `facets: { conversation: true }`（0.3.0 转录 facet） |
| `index.ts` | 注册接线：`chatManager` 字典、`chat` hook 根、删除会话槽条目 + `shell.overlay` 确认框（两段式：`deleteBusyRequest` 用 chat-runtime 的模块级 source）、`setForgetSession` 接线、`settings.section` 归档页、`installChatRouting`；两处 picker 注册共用一个 `pickerInjected(占用源)`，另加 `registerFactory('workspace.picker')`。侧边聊天：整块接在 `ctx.inject(['sidebarRightTabs', 'sidebarRight', 'resources'], …)` 里（冷启动不能让 `ctx.get` 的一次快照决定有无），含 `sidebarRightTabs` 类型注册（`side-chat`，guide order 15）、`sidechat` 资源 provider（`sideChatView` 引用带 `facets: { conversation: true }`）、`sidebar.right.pane.tab` / `.title` 两个 seat、行菜单条目（order 350）、关闭钩子、`shell.overlay` 删除对话框、选中浮动条的 `quote` 影子格与自有 interaction id（另 `sideCtx.inject(['uiConversation'])`，不能进 `inject`——ui-conversation 等本插件的 `uiWorkspace`） |
| `session-actions/RowActionToast.tsx` | `sideChatFailed` 通知（消息已本地化，直接显示）：侧聊创建失败的提示与 `createFailed` 共用一条带图标的 6s 通知 |
| `session-actions/NewSideChat.tsx` | 插件自有：行菜单「新建侧边聊天」（order 350，分叉会话与归档之间），两区共用 |
| `side-chat/address.ts`、`side-chat/contract.ts`、`side-chat/copy.ts`、`side-chat/definition.ts`、`side-chat/delete.ts`、`side-chat/state.ts`、`side-chat/QuoteAction.tsx`、`side-chat/SideChatConversation.tsx`、`side-chat/SideChatDeleteDialog.tsx`、`side-chat/SideChatTab.tsx`、`side-chat/SideChatTitle.tsx`、`side-chat/SideChat.module.css` | 插件自有（侧边聊天）：地址编解码；三处声明合并（`SessionReferenceSourceMap.sideChatView`、`ResourceProtocolMap.sidechat`、`SlotMap['chatManager.sideChat.conversation']`）；两个字典共用的级联提示；tab 类型与 guide 卡；创建/打开/预填交接与标题；关闭→确认→（409）停止并删除；浮动条接管与引用预填；child 会话的 embedded Conversation host 与「只画 Chat」视图（0.3.0 的 `onWorkspaceSelected` 传 no-op）；面板状态页与样式 |
| `WorkspacePicker.tsx` | 锚点接口跨版本适配：0.2.2 的 `Menu` 只剩 `anchorRef`（`getAnchorRect` 已移除），没有宿主锚点时传一个恒为空的 ref —— `Menu` 的 `positioned` 因此为 false，浮层整个不挂载（与旧接口返回 `null` 矩形同一语义）；并前移 rc5 的 `surfaceFlow` + `WorkspacePickerFactory`（`workspace.picker` Factory，见下条） |
| `addon/chat-runtime.ts`、`addon/ChatSection.tsx`、`addon/ArchivedSessionsPage.tsx`、`addon/ConfirmDeleteDialog.tsx`、`addon/use-fill-height.ts`、`session-actions/DeleteSession.tsx` | 插件自有文件，上游无对应文件；`use-fill-height.ts` 只观察滚动视口与导航兄弟、不观察区域自身（避免高度自馈），`ChatSection` 在 `.chatSection` 根上隔离滚轮、聊天列隐藏时把手势留给外壳（分叉锚在 0.2.1，没有 0.2.2 外壳的 `useSectionScroller` 接缝，所以让位策略只能自绘：外壳的 `scroll-handoff` 与这里的容器查询 + `stopPropagation` 是**两处**在决定谁拿滚轮，改任一处都要同时看另一处，`accept14-layout` 的滚轮四条（事件级两条 + 短窗口让位一条 + 有余量时的滚动位置一条）是唯一防线） |

会话菜单里的「删除会话」**不是**分叉改动：它是 `session-actions/DeleteSession.tsx` 注册进 `sidebar.workspaces.session.menu.item`（order 500）的槽条目，因此 `rows/Rows.tsx`、`rows/Rows.module.css`、`rows/AnimatedRows.*`、`pin-order.ts`、`shortcuts.ts`、`stores.ts`，以及 `session-actions/` 下除插件自有 `DeleteSession.tsx` 与已带增量的 `RowActionToast.tsx` 之外的 5 个文件（`ArchiveSession.tsx`、`ForkSession.tsx`、`PinSession.tsx`、`RenameSession.tsx`、`derived.ts`）都与上游逐字节一致。侧边聊天的行菜单条目同理不是分叉改动：它是插件自有 `session-actions/NewSideChat.tsx`。

## 0.3.0 的适配缝（2026-12-15）

- 会话转录在 0.3.0 是按引用声明的 facet：`sessions.retain()` 必须带 `facets: { conversation: true }`。本分叉的 `replaceMain`（`navigation.ts`）与插件 side-chat 资源 provider（`index.ts`）都带；0.2.x 控制器忽略该字段。细节与用户症状见 `side-chat.md`。
- `conversation.content` Factory 新增必填回调 `onWorkspaceSelected`；`SideChatConversation` 用局部对象传入 no-op（运行期多字段，旧类型不报错），主视图不受影响。
- devDependencies 仍对齐 0.2.2-rc.5（构建期类型），不抬到 0.3.0；运行时已在 0.3.0-rc.2（React 19 外壳）上实测，零 console 错误。
- 上游 **0.2.2-rc.5 已有**的 `useWorkspaceAccess`、`sidebar.session.row.trailing`、`useSectionScroller` 等能力，本分叉（锚在 0.2.1）尚未同步；它们不影响本插件的会话栏/侧边聊天功能（只有实验性 Forge 行图标等会用 trailing）。若以后整体同步上游，按上面的同步步骤重签并重跑 fork-diff。
- 平台 `sessions.fork({ origin: 'side' })` 不采用（理由见 `side-chat.md`）。

## 对照记录（fork-diff）

对比记录由 `node scripts/fork-diff.mjs` 生成到 `.scratch/std-fork-diffs/`（空 diff = 该文件与上游逐字节一致；同目录的 `_summary.txt` 记下锚定 commit、本次上游 commit、四类计数与种子表对照）。diff 头部一律写成 `upstream/<相对路径>` / `fork/<相对路径>`，**不含本机绝对路径**（否则每次重生成都会把 8 个非空记录整体改一遍，提交里也留着临时检出路径）；控制台报告的 "N changed lines" 只数 hunk 行。脚本把锚定 commit 写在自身的 `ANCHOR_SHA`：**本机上游检出不在该 commit 上时它以非零退出**（`--allow-moved-anchor` = 有意改锚、须同时重推上表），所以上游前进后上表不会静默失真。**注意它先删记录再比对，退出非零时记录已经是那次错误比对的内容**（2026-11-23 踩过：直接对着 0.2.3-alpha.2 跑，记录被写成 `3 identical / 16 divergent / 8 removed`）。

正确做法是给锚定提交开一个临时 worktree 并把行尾钉成 LF，再把它的 client 目录当参数传进去：

```powershell
git -C F:\workdir\deepseek-harness worktree add <tmp> 5badb15
git -C <tmp> -c core.autocrlf=false -c core.eol=lf checkout 5badb15 -- packages/client/ui-workspace/src/client packages/client/web/src/platform.ts
node scripts/fork-diff.mjs "<tmp>\packages\client\ui-workspace\src\client"
```

跑完 `git -C F:\workdir\deepseek-harness worktree remove --force <tmp>`。**不加 `-c core.autocrlf=false` 会让 22 个文件全部变成「divergent、0 changed lines」**（检出时按全局配置转成了 CRLF；脚本已加了「字节不同但 diff 里没有 `+`/`-` 行即判失败」的守卫，但正确的记录仍然要按 LF 生成）。

它同时把上游 `packages/client/web/src/platform.ts` 的 `PLATFORM_MODULES`（平台种子表的唯一真源）与 `scripts/platform-seeds.mjs` 逐项对照，**不一致同样非零退出**（读不到那个文件时报错、不静默跳过；确属布局不同、没有 `platform.ts` 的检出要显式传 `--allow-missing-seed-file` 才跳过对照）——否则上游新增的种子词会在本分叉一 import 它时就被内联出第二份平台单例，而产物门禁只判「子集」看不见。**不要手工维护这些 diff**。

## 槽契约：三处 directory-flow hole 必须一起声明

2026-11-23 真机定位，「添加工作区」按钮消失的原因：组合的目录选择器包（`dsh-client-ui-directory-picker-native` / `-browse`）把三条 slot 注册放进**同一个生成的 effect**——`native` 版外面还套一层 `ctx.remoteAccess.whenAccess('directoryPicker/pick', …)`，`browse` 版直接三层 `slots.inject`；两者都逐层等 hole 被声明，任一处未声明就一步都不执行，于是**三处一起空着**：会话栏头部的「添加工作区」按钮（`directoryFlowAvailable &&` 那条）与空白会话 hero 的「添加工作区…」同时消失。

现场的四个"看起来很健康"都是真的，因此很容易误判：boot 图里 picker 那一行**在**、客户端 entry fiber 状态 `ACTIVE`（`2`）、`uiWorkspace` 与 `remoteAccess` 服务都在、**零 console 错误**；唯一线索是 `ctx.slots.entries(hole).length === 0`（诊断时临时把它写进 `document.body.dataset`，定位后已删除）。

分叉锚在 0.2.1、那时还没有 `workspace.picker` Factory，所以本插件只声明了两处 hole —— 修法是前移 rc5 的 Factory（`SlotFactoryMap['workspace.picker']` + `WorkspacePickerFactory` + `registerFactory`，见上表的 `WorkspacePicker.tsx` / `contract/slots.ts` 行）。

**回归判据是 `accept15-add-workspace`**（断言清单见 `probes.md`）。`ACCEPT_ARM=plugin|builtin` 两个组合各跑一遍，结果必须一致（本轮实测：禁用 = 内置 = 全绿，启用未修 = 红 3 条，修后 = 全绿）。

## 客户端陷阱：写 store 的 effect 依赖

`WorkspaceBrowser` 的 `retainAccountKeys` effect 会无条件重写 view store 的 `sessionOrderByAccount`。它的依赖**只能是不读该 store 的值**（上游用 `workspaces`）；一旦换成由 `sessionOrderByAccount` 派生的数组（`orderedWorkspaces` / `orderedWorkspaceAreaWorkspaces` 之类），就形成 写入 → 派生值换新身份 → effect 重跑 的自馈环，表现为 React #185「Maximum update depth exceeded」，`sidebar.workspaces` 槽条目被错误边界接住、整个会话栏浏览区空白（其余面板正常）。改动任何写 store 的 effect 依赖后，必须真机跑 boot 探针。
