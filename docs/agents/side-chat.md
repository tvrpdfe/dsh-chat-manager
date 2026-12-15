# 侧边聊天（侧边栏里的分叉会话）

改这条特性前读它：它记的是**为什么这么接**与**平台边界在哪**，验收项的来源是 `.scratch/side-chat/spec.md`。

## 它是什么，不是什么

侧边聊天 = 官方**分叉会话**（`ctx.sessions.fork`，不递增标题）。分叉点取主会话最后一个 `turn/end`；子会话拿到 0..分叉点 的整份前缀、继承 cwd，并被平台标记 `isSeeded: true`（因此不会自动起标题）。分叉之后两侧互不可见：主会话的新消息不进子会话，子会话的对话也永不回写主会话。

**平台不会告诉你这是一个侧聊。** rc.5 的分叉子会话头部没有 `parentSession`、没有 `origin`（只有被委派的子会话才有 `origin: 'subagent'`），也没有任何隐藏字段。所以插件自己维护一份登记表，并以此为唯一身份来源。

## 三个入口，一条创建流程

| 入口 | 代码 | 打开方式 |
| --- | --- | --- |
| 侧边栏「开始」页第二张卡 | `src/client/side-chat/definition.ts`（guide `order: 15`） | 平台按 kind `openTab('side-chat')` 开一个**启动页**，`SideChatLauncher` 创建分叉后 `openResource(..., { replaceTab: true })` 把启动页换成真正的标签页 |
| 会话「⋯」菜单 | `src/client/session-actions/NewSideChat.tsx`（`order: 350`，分叉会话与归档之间） | `openSideChat()`：必要时先把目标会话切到主视图，等侧边栏的 `mounted` 认账，再创建并 `openResource` |
| 选中文字浮动条 | `src/client/side-chat/QuoteAction.tsx` | 同上，另把选中文字作为一次性交接（`queueSideChatPrefill`）预填进新侧聊的输入框 |

三条都走 `src/client/side-chat/state.ts` 的 `createSideChat()`：`sessions.fork({ sessionId })` → `POST /api/chat-manager/register-side-chat` → `refreshChatState()`。**登记失败时把刚建的分叉删掉**，否则它就是一个普通分叉会话，会出现在会话栏里。

## 地址与资源

标签页地址是 `dsh-resource://sidechat/session/<childSessionId>`，`src/client/side-chat/address.ts` 解析/拼装。地址是布局持久化里唯一保留的身份（平台只存 `{ id, kind, contentId, title }`，**导航参数会被丢弃**），所以子会话 id 必须编进 path。启动页的地址是 `sidebar://side-chat`（平台 `pageAddress(kind)` 恒为 `sidebar://<kind>`，不带 id），同一个 tab 类型靠解析区分两者。

`ctx.resources` 的 `sidechat` provider（`src/client/index.ts`）在地址上 `sessions.retain()`，把引用交给 `SessionProvider`，标签页卸载时释放——这就是"打开标签页会激活常驻代理"的实现，也是它唯一该发生的地方。**这个引用必须带 `facets: { conversation: true }`**（0.3.0 起；见下节）。

## 面板为什么这样画

标签页正文注册在 `sidebar.right.pane.tab`（key = 定义 id），并声明一个 session 作用域的 child（`chatManager.sideChat.conversation`），这样它才拿得到 `SessionProvider`/`renderSlot`。child 里用平台的 `conversation.content` Factory（`variant: 'embedded'`）并把 views 换成「只画 Chat」的本地视图，于是有完整转录 + 输入框、没有主区那套标题与视图标签——与内置 `ui-subagent` 的侧栏聊天同一套接法（该包不在本 profile 里，所以是本地复刻）。

**不要给 `conversation.content` 传会话 id**：这个 Factory 继承渲染位置的会话，外层的 `SessionProvider` 才是切换会话的机制。

- 面板顶部一条说明：`侧边聊天 N · 这是主会话的分叉…`，编号与把手的标题同源（`sideChatTitleText`）。
- 恢复时**只剔除真正死掉的标签页**：登记表已加载、会话列表已就绪、该子会话既不在登记里也不在列表里、且标签属于前台会话，四条同时成立才自动关闭（并抑制删除确认）。任何一条不成立都保留标签页，由面板的「该侧边聊天已不存在」页兜底——半加载的页面不得替用户扔掉真实的侧聊。

## 0.3.0 的转录 facet 与 Factory 回调

0.3.0-rc.2 把会话转录改成按引用声明：`sessions.retain()` 的引用只有带 `facets: { conversation: true }` 时，ui-conversation 才会折叠事件流并发布 Conversation。没有这个 facet 时，侧边聊天标签页会正常显示编号、banner 和输入框，但转录为空：既看不到继承历史，发出的消息和回信也不会出现，console 零错误（2026-12-15 用户报告的线上症状）。`sidechat` 资源 provider 与主视图 `replaceMain` 的 `mainView` 引用都带它；0.2.x 的控制器忽略额外字段，所以同一份产物兼容两代。主视图以前只靠侧边栏 `sidebarView` 的引用偶然带上 facet，不能再依赖这一点。

0.3.0 的 `conversation.content` Factory 还要求 `onWorkspaceSelected`；`SideChatConversation` 在局部 `factoryInput` 里传一个不 adopt 的 no-op。组件保留 `ui-subagent` 的 `phase`/`hero` 规则：正常侧边聊天继承转录、停在 active；分叉空会话的异常路径仍会显示 hero，但 picker 不改变主视图。平台自己的 `client-ui-sidechat` 固定 `active/hero=false`，本插件没有采用这条更严格的做法。

**不采用 `sessions.fork({ origin: 'side' })`**：本插件的侧边聊天仍以普通分叉 + 自有登记表为身份来源；登记表继续是唯一身份来源。0.3.0 的 `session.list()` 不按 origin 过滤（过滤只发生在 `session.search()`），所以“列表过滤导致重启后无法再 retain”不是理由；改成平台 origin-side 属于另一项设计变更。内置 `ui-subagent` 现在也有同形的 sidebar chat（`sidebar.chat.conversation`），可按它的接法核对本插件，但不要改成依赖该包（它不提供本插件需要的删除/级联语义）。

## 登记表

文件在 `<DSH_HOME>/dsh-chat-manager/side-chats.json`（`DSH_HOME` 语义同平台：`$DSH_HOME`，否则 `~/.dsh`），形状 `{ version, sideChats: { <childId>: { parentSessionId, seq, createdAt } } }`。旧版本里的 `counters` 字段会被忽略，下一次写入即消失。

- 读-改-写 + 同目录临时文件原子替换 + 文件戳复核（与日期文件夹里的 `.dsh-chat.json` 同一套纪律）；读失败不写、解析失败隔离成 `.corrupt-<ts>` 后重建；每个改动只碰点名的那一条。
- **文件戳复核不是跨进程 CAS**：两个宿主若在同一文件戳窗口内同时写入，后写者仍可能覆盖先写者（先写的那条会退回成普通会话可见）；登记文件被手工改成两个同号侧聊时，标签标题会重复。这两条是已知边界，不在本插件内修。
- `seq` 取父会话当前未被占用的最小正整数：关闭一个侧聊就释放它的编号，下次创建复用。编号只是开着的那几个标签的标签，持久身份是键里的子会话 id。
- 登记校验：父/子会话必须存在、父会话本身不能是侧聊、子会话不能与父会话同一（自指会让级联删除重入自身路由）、子会话不能改挂到另一个父会话；重复登记幂等并返回既有序号。
- 删除任何会话都会清掉它的登记（第 7b 步）；删除父会话时先对**全部子会话**做一次只读工件解析（含 POSIX 活体拒绝），再进活动闸门，然后子会话先走同一条删除路由、最后删父会话（级联，fail-closed，响应带 `deletedSideChatIds`）。先解析后停工作，是因为闸门会真的停掉子会话的回合，而 POSIX 租约拒绝要到子会话自己的路由才发生——顺序反过来会白停一次。登记里自指的条目（手工改文件才可能出现）在级联前被过滤掉，否则删除会重入同一 id 无限递归。

宿主把登记写进 `/state.sideChats`，浏览器半据此：从会话栏两区、两处搜索、归档列表里隐藏这些 id，并给标签页编号（`sideChatTitleText`）。**分叉到登记落盘之间**另有两层客户端隐藏：fork 前记下的会话 id 基线（`beginSideChatFork`，排除 fork 期间新出现的会话）与 `onCreated` 写下的具体「待登记集合」（`pendingSideChats`）。平台在 `sessions.fork` 里先投影列表、后调 `onCreated`，只靠待登记集合会晚一帧；快照带上登记后集合自然清空。

**侧边栏服务用注入等待，不在 apply 时 `ctx.get` 一次**：冷启动时 `ui-sidebar-right` / `resources` 可能晚于本插件 apply，提前读快照会让所有入口静默缺席（用户看到的"重启后侧聊全没了"）。`src/client/index.ts` 把整块接进 `ctx.inject(['sidebarRightTabs', 'sidebarRight', 'resources'], …)`，服务到位后才挂载；会话栏本体不受影响。

## 关闭即删除

平台的关闭钩子（`ctx.sidebarRight.registerCloseHandler`）是**同步的、在移除标签页之前**跑，抛错会让标签页关不掉并在 console 留 `Sidebar tab close failed`。所以钩子只做一件事：把关闭的标签页塞进待确认队列（`queueSideChatClose`，微任务合并批量关闭），标签页照常关闭；随后插件自己的删除确认框回答它：

- 取消 → 按原地址重开（必要时先切回该会话），会话与登记原样；
- 确认 → 走 `/api/chat-manager/delete-session`（与删会话同一条路由）；
- 宿主回 409（有运行中的工作）→ 转第二段「停止并删除」，取消则重开。

**收起侧边栏不触发关闭钩子**，所以"收起不删除"不需要额外代码——探针钉住这一事实。级联删除删掉的侧聊标签页由插件自己关闭，并先用 `suppressSideChatClose` 抑制确认框。

## 引用入口为什么"接管"浮动条

平台的选择浮动条是 keyed 槽 `conversation.chat.text-interaction`，**一次只渲染一个组件**（由其 interaction id 决定），而内置「引用文本」（`message-quotes`）在任何有效选区都会打开它。所以第二颗按钮加不进去：插件以 `key: 'quote'`、`priority: -1`（更低者渲染）**遮蔽同一个格子**，在自己的组件里把内置按钮的行为原样重画一遍（同样调 `insertQuote`、同样清选区、同样 dismiss），旁边再放「侧边聊天中引用文本」。

同时注册自己的 interaction id + 同名 keyed 条目，作为 `message-quotes` 被禁用时的兜底：那时内置 interaction 不会打开浮动条，插件自己的会。侧聊自己的面板里不渲染第二颗按钮（`isSideChatSession`），所以不存在"侧聊的侧聊"。

预填走一次性交接：入口创建侧聊后把文字挂到 `pendingPrefill`，标签页挂载时在 child 会话的 composer 上 `inputActions.insertQuote(text)`（原子引用 chip，与内置引用块同一种），**不自动发送**。

## 验证

真机探针（`.scratch/`，`accept2-lib` 的 `check/finish`）：

| 探针 | 守什么 |
| --- | --- |
| `accept19-side-chat-core` | 卡片位次与文案、创建分叉、创建瞬间聊天区不出现新行（DOM 突变观察）、标签页与标题、继承转录、主区转录仍可见、侧边聊天自己跑一个回合且父会话日志逐字节不变、登记编号、隐藏与搜索（2026-12-12 复审轮在合成夹具上 30 条全绿；2026-12-15 在 0.3.0-rc.2 隔离宿主上 32 条全绿，新增回信可见与主区转录断言） |
| `accept21-entries-close` | 行菜单入口与顺序、编号 1→2、引用入口创建并预填、关闭确认的取消/删除、删除后登记与日志（顺序断言为 `startsWith`；2026-12-12 复审轮 24/28，红项是引用 chip 的 `>` 文本表示与侧聊内浮动条，属探针旧假设，见 `probes.md`） |
| `accept22-fixups` / `accept23-workspace-nested` | composer 内的引用标记、侧聊内浮动条只有内置按钮、收起不删除（`accept22` 2026-12-12 复审轮 7/10，红项仍是 chip 文本与工作区夹具，见 `probes.md`；`accept23` 未重跑） |
| `accept25-restart` | 宿主重启后标签页恢复与编号、只恢复未删除的、日志缺失的"已不存在"页（最后的级联确认由 `accept26` 覆盖；收尾按钮文案已修；profile 改由 `DSH_PROFILE` 指定） |
| `accept26-batch-cascade` | 删除父会话的级联：确认框点名 N 个侧聊、确认后登记/父与子日志/行/标签页全清（2026-12-12 复审轮 10/12，红项是两个标签时「关闭其他」只关一个的旧假设与随之而来的计数快照窗口，见 `probes.md`） |
| `accept27-batch` | 三个标签页「关闭其他」合并成一条确认（正文列出名字）、取消全部恢复、确认只删被关的那些（2026-12-12 复审轮 12 条全绿） |
| `accept28-running` | 工作区区行菜单里的同一入口；侧聊回合运行中关标签页 → 宿主 409 → 第二段「停止并删除」→ 取消后标签页重开（2026-12-12 复审轮 8/10：工作区夹具与 mock 秒回导致的两条红，见 `probes.md`） |
| `accept29-side-chat-boot` | 冷启动后聊天区与「开始」页卡片仍在、创建瞬间会话栏不闪出新行、旧 `counters` 登记文件不影响编号（新开一个是「侧边聊天 1」且写入后 counters 消失）、创建侧聊前后日期文件夹清单不变（不为侧聊新建聊天文件夹、根目录无散落文件）（2026-12-12 复审轮 10 条全绿） |

跑之前必须用一次性 `$DSH_HOME`（见 `verification.md`），并且**重启宿主后浏览器不要换 profile**——侧边栏布局存在 localStorage，换 profile 等于换用户。`accept25` 自己起停宿主，需要 `DSH_BIN` 指向要跑的 `dsh` 的 `lib/bin.js`（不再硬编码本机 npx 缓存路径），profile 用 `DSH_PROFILE`（默认 `cmtest`）。
