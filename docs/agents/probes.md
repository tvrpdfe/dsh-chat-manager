# 探针清单与覆盖

触发：想知道某个行为由哪个探针守着；给一次改动挑要跑的探针；新增或修改探针；判断一次红是插件回归还是夹具问题。运行方法与隔离宿主见 `verification.md`。

## 共享库

- `tools/cdp-lib.mjs`：启动/连接/求值/清理（等 stderr 管道关闭后删临时 profile，检查 `%TEMP%\dsh-cdp-*` 残留为 0）。
- `.scratch/accept2-lib.mjs`：`check(name, ok, detail)` 与 `finish(label)`（打印 `PASS/FAIL` 摘要并把失败变成 `exitCode 1`）、`openApp`、`waitForApp`（等待预算默认 90×2s）、`sleep`。
- `.scratch/accept-acl-lib.mjs`：`accept10` / `accept10-phase2` / `accept11` 共用的 ACL 读取。按 **SID** 读 `icacls /save` 的 UTF-16LE 描述符 ⇒ 与账户名是否非 ASCII、控制台代码页是什么都无关；三个探针各抄一份「utf8 读 `icacls` 再和 `USERDOMAIN\USERNAME` 比字符串」时，非 ASCII 账户名上会给出假绿/假红——与插件自身旧实现同一个坑。

## 观察式探针（round 2）

这 5 个探针都接上了断言（不是只打印观察值）：

- `accept2-regress`：boot 断言（画出会话行、无槽错误、双区域 + 分隔条、聊天区标题、新建聊天按钮、零 console 错误、view store 在 2s 空闲里不再被写——自馈环的判据），以及**两区标题一起**的断言。0.2.1 隔离宿主上 8 条全绿。
- `accept3-boot-chat`：同上的 boot 断言主体，12 条全绿。
- `accept3-settings`：归档栏目注册、文案无 `time.*` 键名泄漏、至少一条归档行且标题/时间都渲染出来、归档行的删除按钮打开确认框（按**屏上可操作**的对话框数计 === 1，见 `verification.md` 第⑥坑）并点名该会话、取消后行仍在且无整页刷新。**空归档 = 失败**，夹具缺失不得当绿灯。打开设置：外壳有 `aria-label="设置"` 按钮就点它；没有时发 Ctrl/Cmd+Alt+Comma（0.3.0 的设置快捷键；0.2.2 的 shell 同样没有该按钮，但它也注册了 `settings.open`，本轮未在 0.2.2 重跑该探针）。破坏性分支取「屏上可操作且同时有取消/删除按钮」的最上层确认框，不用 `querySelector('[role=dialog]')` 取第一个（设置面板自己也是 dialog，且里面也有「删除」行按钮）。
- `accept3-routes`：五条路由的状态码与响应形状 + 未注册路径不返回 200，8 条全绿。
- `accept3-menu-pin-hover`：悬停才出现动作条且每个动作有真实盒子与图标、菜单六项不重复且删除项配色与其余项不同、置顶/取消置顶在宿主账本里生效、重载后仍在、分组顺序里带 `[PIN]` 标记（0.2.1 时代 16 条全绿；侧边聊天入口加入后菜单改为六项，本轮只同步断言，未在 0.3.0 重跑该探针）。

设置页探针的断言分两段：平铺的（栏目、泄漏、归档行、无 console 错误…）每次运行都跑；对话框/取消/删除那几条在 `if (delRect !== null)` / `if (cancelButton !== undefined)` / `ACCEPT_DESTRUCTIVE=1` 分支里（本轮那次实跑共 18 条）。所以**别把它当固定条数引用**，要写就写"平铺 N 条 + 至多 M 条分支断言"并现场数。接线时各踩过一次「断言写错」（即第⑥、⑦坑），两次都由探针自己打印的证据纠正，没有靠放松断言过关。

## 菜单、删除与归档

- `accept5-menu-mouse.mjs`：菜单鼠标可达性。
- `accept6-delete-durable.mjs` + `accept6-phase2.mjs`：设置页删除持久性两阶段。
- `accept7-row-menu-delete.mjs` + `accept7-phase2.mjs`：**行菜单**删除持久性两阶段 + 置顶集清理。夹具 = 聊天区当前空白行；空白行的动作条被上游整条隐藏，所以先给它一轮真实对话。
- `accept8-restore.mjs` + `accept8-phase2.mjs`：**归档恢复持久性**两阶段——恢复后账本 `workspace.json` 立刻不含该 id、日志目录的**文件名清单与各文件字节数**逐项未变、行回到聊天区、重启后仍在原位。夹具取隔离副本里现成的非空白聊天行，所以既不建聊天文件夹也不花模型轮次。打开设置页时：外壳有「设置」按钮就点它，否则发 Ctrl/Cmd+Alt+Comma（0.3.0 外壳没有该按钮）；探针先断言设置面板确实打开，再继续恢复断言。
- `accept9-live-guard.mjs` + `accept9-phase2.mjs`：**删除的诚实边界**两阶段——活跃会话的日志被带外删除 ⇒ 请求必须被拒且不写墓碑；重启后同一幽灵行必须能删掉。阶段二从抓到的网络事件里读那次删除的**真实状态码**，不从对话框文案反推。
- `accept13-delete-ui.mjs`：S1–S8 轮的**行菜单删除**真机路径（DSH_HOME 副本 + 隔离聊天根）。断言路由仍返回 200、删掉日志目录、摘掉工作区席位、保留同工作区的兄弟会话、不整页刷新。
- `accept13-s1-root-file.mjs`：聊天根存在但列不出来（`DSH_CHAT_MANAGER_ROOT` 指向普通文件）时，删除仍须成功（日志删除是主操作），且跳过的登记清理必须**可诊断**（宿主 stderr 有带插件前缀的告警），不静默。

## 布局与「添加工作区」

- `accept14-layout`：共 **30 条**断言（列表余量 ≥20px 时另加 2 条滚动位置断言）。
  - 三档窗口各 5 条：聊天区底边贴住滚动视口底、外壳不再滚动、分隔条 8px 且两栏 >80px、根节点行内高度 = 产物 `planSectionFillHeight` 现算值、**聊天列与工作区列的落座左右缘逐像素相同**——几何改写换掉了变量族，必须证明一条边都没挪。
  - 两秒空闲尺寸一字不变（ResizeObserver 自馈判据）。
  - 分隔条**两个极限各拖一次**，每次 3 条：两栏可用、被夹的那栏落在 80px 地板区间 79–96px、聊天区仍在视口内。
  - 滚轮**事件级**两条：在 `[data-sidebar-scrollport]` 的 **bubble** 阶段挂计数器（正是外壳 `scroll-handoff` 的监听阶段），聊天区滚轮到不了外壳、工作区滚轮到得了；两条同时成立才过，单条会被"滚轮整体失效"蒙混。
  - **短窗口四格**：区块被夹到 `DEFAULT_SECTION_MIN_HEIGHT`、外壳确实可滚、容器查询把聊天座位设成 `overflow-y:hidden`、聊天区滚轮**被交还外壳**——最后这格覆盖 `ChatSection` 里"聊天列隐藏时让位"的分支，全高布局永远走不到它。
  - 滚动位置那一对只在列表确实有 ≥20px 余量时才加判（行数是虚拟化渲染的、随宿主状态在 88–190px 之间变，宁可打印 `NOTE` 也不拿动不了的数当绿灯）；事件级那两条永远判。
- `accept15-add-workspace`：「添加工作区」按钮回归判据。9 条 + 1 条按组合条件判定：boot、boot 图里 picker 行、头部渲染、`.headerActions` 恰好 `["视图选项","添加工作区"]`、按钮**在头部内且别处没有**、28×28 可见图标按钮、`aria-keyshortcuts` 仍在、零 console 错误；带 `ACCEPT_ARM=plugin|builtin` 时另判「这一次跑的是哪个组合」——`chat-manager` 行与内置 `ui-workspace` 行必须一有一无，否则"插件没装上、内置顶上"也会全绿。两种组合各跑一遍，结果必须一致（本轮实测：禁用 = 内置 = 全绿，启用未修 = 红 3 条，修后 = 全绿；两边的 `.headerActions` 都是 `["视图选项","添加工作区"]`、按钮都是 28×28、`aria-keyshortcuts` 都是 `Control+Alt+O`）。背景见 `client-fork.md` 的「三处 directory-flow hole」。

## Windows ACL 与聊天文件夹

- `accept10-chat-folder-acl.mjs` + `accept10-phase2.mjs`：**Windows 聊天文件夹可预置性**两阶段。隔离聊天根由操作者用 `/inheritance:r` 造成只剩 `BUILTIN\Users:(OI)(CI)(M)`，探针的 0b 断言根上**没有任何**授予该用户的完全控制项；负面对照文件夹由探针自己在只继承 Modify 的父目录里造。
  1. 负面对照：对自建文件夹跑平台 `AclWriteGrant.create(workspaceWriteSid(dir)).add(dir)`，必须以 `SetNamedSecurityInfoW failed (Win32 5)` 失败。
  2. **修复前测量**：同样由探针自己（而非路由）创建**今天那个日期文件夹**，同一次平台调用也必须失败。
  3. 随后删掉它，让 `ensure-date-folder` 重新创建并报告 `folderAccess.changed`、磁盘上出现该用户的非继承完全控制项。
  4. 同一次平台调用在**同一个文件夹**上必须成功（修复的端到端证明，①②就是它的对照；不做②的话，"根从来就不缺权限"也能全绿）。
  5. 再调一次路由必须 `changed:false`（幂等）。
  6. 阶段一在宿主运行期自建的日期文件夹不得被修复，该观测与"修复前失败原文"一起写进结果文件；阶段二在重启后断言它们成立、且该文件夹已被启动扫描修复。
  7. 收尾**先关浏览器再删**（`verification.md` 第⑤坑），且只有探针自己在根里写的 `.accept10-probe` 标记存在时才整根删除，否则只删自己造的那两个文件夹——误配 `DSH_CHAT_MANAGER_ROOT` 时阶段二在第一个检查就抛错，绝不递归删真实聊天树；`%TEMP%\dsh-cdp-*` 残留为 0。
- `accept11-acl-deny-shapes.mjs`：**DACL 判定形状**，**单阶段、不需要宿主**——只在自己造的 `%TEMP%\dsh-accept11-*` 里造形状，用平台 `AclWriteGrant.create(workspaceWriteSid(dir)).add(dir)` 当**基准真相**。
  - A：显式完全拒绝本账户（icacls 渲染成 `(N)`）叠在继承的完全控制之上 ⇒ 修复前平台授权必须失败、判定必须 `{ok:true,changed:true}`、修复后平台授权必须成功、再判两次必须 `changed:false`；并断言沙箱自己写下的 `Everyone:(DENY)(FILE_DELETE_CHILD)`（SDDL 里拼作 `D;CI;DT;;;WD`）不触发拒绝。
  - B：`BUILTIN\Users` 完全拒绝 ⇒ 必须 `{ok:false,changed:false}` 且点名 `S-1-5-32-545`、**不得写任何 ACE**；随后探针**自己**补上那条 allow（正是插件拒绝做的写），断言组拒绝仍在它前面、平台授权**仍然失败**（"写 allow 压不过组拒绝"是量出来的，不是断言的）。
  - C：只继承 Modify 的父目录（`E:\` 形状）⇒ 修复 + 平台授权成功。
  - D：同一形状放在非 ASCII 路径（`测试文件夹-中文`）下同样成立。
  - E：完全控制只经 `BUILTIN\Users` 组到手（平台授权此刻已经成功）⇒ 判定仍会补一条自己的 ACE（有意的保守），而下一次判定必须 `changed:false`（一次性代价）。
  - Z：自建 scratch 树必须删净——先摘掉自己造的 deny，否则那个目录连删都删不掉。
- `accept12-window-check.mjs`：聊天文件夹提示词的「首轮窗口」检查。**只读、不需要宿主也不需要浏览器**，可直接对实盘跑：`node .scratch/accept12-window-check.mjs [YYYY-MM-DD] [session-id]`，默认今天的日期文件夹 + 最近有日志的登记聊天。它读聊天登记表、按 zstd 帧解压会话日志、看目录 mtime，**先判「这次能不能判」**：
  ① 每个 zstd 帧都解压成功；② 该会话确有本人的 `user/message`（`source.kind === 'user'`，否则下面的快照断言只是在空列表上空转）；③ 会话日志比 `lib/index.js` 新（否则它可能压根没跑过这份代码——这条 FAIL **不代表窗口失败**，只是无法归因，详情里写明处置）。

  这条归因判据是必要而非充分：构建之后没重启的宿主仍在跑旧字节，而本探针不读宿主、拿不到 `hostStartedAt`——它只在检查详情里**提示操作者**有宿主时用 `/state` 的该字段交叉核对（探针自己没有这条代码路径）。

  **再判窗口**：④ 首个 `system/message` 的 seq **早于**那条用户消息（它就是那一步的组装，事后补写不算）；⑤ 该快照已带这一节（期望文本用产物里的 `chatFolderSectionText` **现算**，措辞改了判据不失效；"这一节" = holdoff 文本或**本会话自己的**文件夹路径）；⑥ 该会话没有任何一次组装留空；⑦ 每次点名的文件夹都是本会话自己的；⑧ 该会话的聊天文件夹比会话年轻（排掉"文件夹本来就存在"造成的假绿）；⑨ 日期文件夹根没有**本会话运行期间**写下的散落文件（更早的残留只列出、不判失败，免得把别的会话或用户手放的文件的账算到本会话头上；**插件自己的登记簿文件不计**——`.dsh-chat.json`、它的 `.tmp-` 临时副本与 `.corrupt-` 隔离副本都是宿主写的，算进来会把宿主的行为记成模型的散落）。

  正反对照已跑过：修复前 `bubble-sort-5` 红在⑤⑥（首快照 `EMPTY`），修复后 `bubble-sort-7` 绿（首快照 `holdoff`，模型按提示先列目录、文件夹出现后才写，日期文件夹根无散落文件）。

## 侧边聊天（侧边栏分叉会话）

全部用隔离宿主 + 一次性浏览器 profile；**跨重启的那一个必须有意识地复用同一个浏览器**（侧边栏布局存在 localStorage），所以它自己起停宿主进程。

- `accept19-side-chat-core.mjs`：**2026-12-12 复审轮补建匹配夹具后 30 条全绿**（此前 29 条已跑绿 + 1 条新增闪行观察未重跑）；**2026-12-15 在 0.3.0-rc.2 隔离宿主上 32 条全绿**。夹具是一个自建的单回合聊天（`ACCEPT_SESSION_ID`；继承转录的期望文本默认 `只回复数字`，其他夹具用 `ACCEPT_PARENT_TEXT` 传入）。断言：卡片在 guide 第二位且文案齐全、点开替换 guide 页并得到「侧边聊天 1」、banner、标签页内有 composer、主区 composer 仍在、**主区转录仍显示夹具文本**、**继承转录**、无槽错误、创建瞬间聊天区不闪出新会话行（DOM 突变观察）、登记表 seq=1/父会话正确/地址带侧边聊天会话 id、侧边聊天里跑完一个回合（侧边聊天会话日志变化）且**新问题和新回信都出现在转录里**（侧边聊天提示词要求一个不在提示词里的计算结果，探针在该结果出现在转录后才算回信可见）而**父会话日志逐文件字节不变**、两区与聊天搜索都不出现它、零 console 错误。
- `accept21-entries-close.mjs`：行菜单入口与顺序（分叉之后、归档之前，顺序断言用 `startsWith` 以容忍「分叉会话 Ctrl + Shift + F」的快捷键后缀）、点击创建编号 1、选中浮动条的两颗按钮、引用入口创建编号 2、关闭→确认文案→取消恢复→再关闭→确认删除（登记与日志目录都消失）。2026-12-11 修了顺序断言；2026-12-12 复审轮 24/28，红项是引用 chip 的 `>` 文本表示、侧聊内浮动条与三标签时的收起断言，属旧夹具假设（见历史记录）。
- `accept22-fixups.mjs`：composer 内的引用标记（`quoteish` 计数或 `quote` 类名，且不自动发送）、收起侧边栏的几何判据（`[data-rightbar-col]` 宽度 749→0、strip 不可见）、展开后标签页全回来。**要求显式 `DSH_HOME`**（它会真的创建/删除侧聊，写该 home 的登记表）。
- `accept23-workspace-nested.mjs`：侧聊面板里选中文字时浮动条**只有「引用文本」**（页面此时有两个 surface，要遍历所有可见的，且要等 React 提交后再读）。它原本还想断言**工作区行菜单**里同一个条目——该区的分组在一次性浏览器里默认折叠，两次尝试都没取到可见行，这条断言因此**未达成**（条目本身与聊天区共用同一个槽列表）。
- `accept25-restart.mjs`：**一次浏览器 + 两次宿主重启**。两个侧聊标签页恢复且编号不变、重启后仍隐藏、删一个再重启只恢复另一个、日志被带外删除时显示「该侧边聊天已不存在」+ 关闭按钮、最后删除父会话的级联确认。宿主可执行文件读 `DSH_BIN`（指向 `dsh` 的 `lib/bin.js`；未设即 exit 2），另要求显式 `DSH_CHAT_MANAGER_ROOT`；不再硬编码本机 npx 缓存路径；收尾确认按钮按「删除会话」前缀匹配（2026-12-11 修；2026-12-12 复审轮未重跑它，profile 改由 `DSH_PROFILE` 指定）。
- `accept26-batch-cascade.mjs`：删除父会话的级联——确认框里出现「同时会删除该会话的 N 个侧边聊天」、确认后登记为空、父与子日志都消失、行与标签页都不残留（2026-12-12 复审轮 10/12，红项是两个标签时「关闭其他」只关一个的旧假设与随之而来的计数快照窗口，见历史记录）。
- `accept27-batch.mjs`：**12 条：2026-12-12 复审轮全绿**（此前 11 条已跑绿 + 1 条新增序号断言）。三个侧聊标签页上「关闭其他标签页」→ 一条正文列出名字的「删除 2 个侧边聊天？」确认；取消后三个标签页都回来；再关一次并确认后，只删掉被关的那两个（登记剩 1、标签页剩 1、两个日志目录消失）。
- `accept28-running.mjs`：**2026-12-12 复审轮 8/10**：两条红分别是工作区夹具不可见与 mock 秒回看不到「停止生成」，不是 409 路径回归（见历史记录）。正常夹具下逐个展开工作区分组后取一条**工作区**会话行，断言它的菜单同样是「分叉会话 → 新建侧边聊天 → 归档会话」；再建一个聊天夹具与一个侧聊，向侧聊发一个长提示，等 composer 出现「停止生成」后立刻关标签页——宿主真的回 **409**，弹出第二段「停止并删除此会话？… 进行中的回合」，取消后标签页重开、登记保持。判据要等平台提交后再读（关闭确认、第二段对话框都是先设 store、后渲染）。
- `accept29-side-chat-boot.mjs`：**10 条（夹具带旧 `counters` 时 11 条）；2026-12-12 复审轮在 10 条的干净夹具上全绿**，并新增「创建前后聊天根清单不变」一项。冷启动后聊天区与「开始」页卡片都挂上（`ctx.inject` 等待侧边栏服务，而不是 apply 时 `ctx.get`）；创建侧聊的整段 DOM 突变里**不出现新的会话行**（fork 的 `projectList` 早于 `onCreated`，靠 pre-fork 基线隐藏）；新开一个显示「侧边聊天 1」。若夹具 home 带旧 `counters`，另断言写入后 `counters` 消失。要求 `ACCEPT_SESSION_ID`、`DSH_HOME` 与宿主 URL。

夹具约定：`accept19` / `accept21`–`accept23` / `accept25` / `accept28` / `accept29` 从 `ACCEPT_SESSION_ID` 取夹具会话；`accept19` 可选 `ACCEPT_PARENT_TEXT` 指定继承转录的期望文本。`accept25` 自己起停宿主（读 `DSH_BIN`）并要 `DSH_CHAT_MANAGER_ROOT`，其余跑在操作者起的隔离实例上。所有会读登记表或会话目录的探针都要求显式 `DSH_HOME`。

## 硬闸

`accept6` / `accept6-phase2` / `accept7-row-menu-delete` / `accept7-phase2` / `accept8` / `accept9` / `accept9-phase2` / `accept10` / `accept10-phase2` / `accept13-delete-ui` **要求显式 `DSH_HOME`**（未设即 exit 2，连浏览器都不启动）；`accept3-settings` 在 `ACCEPT_DESTRUCTIVE=1` 时要求显式 `DSH_HOME` **和 `DSH_CHAT_MANAGER_ROOT`**（否则 exit 2），并在删除前确认 Host 的 `dshRoot` 确实是这个隔离目录；`accept10*` 也要求显式 `DSH_CHAT_MANAGER_ROOT`（它要改权限的那个聊天根就是它自己建的隔离目录）。

为什么它们要显式声明这些覆盖点：

1. 删除类探针会改写账本并摘置顶，`accept8`/`accept9` 要动归档账本——`accept8` 是「归档→恢复」的往返（另断言夹具不在置顶集，否则归档摘 pin 会让往返不等价）。
2. 它们的判据全部来自**那个 home 的磁盘文件**（账本、会话目录清单、字节数），未设变量时读到的会是实盘 `~/.dsh`，于是把实盘状态当作验证实例的结果（假红或假绿都可能）。

**删除类探针的夹具必须是探针自建，或者宿主必须显式隔离到探针自己的聊天根（`DSH_CHAT_MANAGER_ROOT`）并在删除前核对 Host 的 `dshRoot` 确实是这个根**：删除路由第 ④ 步会改写聊天根的 `.dsh-chat.json`（聊天根不随 `DSH_HOME` 隔离），用复制来的真实聊天会话当夹具会摘掉用户的登记（本轮踩过一次，已按原文补回并写入报告）。

## 0.3.0-rc.2 兼容复查（2026-12-15）

隔离宿主用桌面端安装目录里的 0.3.0-rc.2 CLI（`ELECTRON_RUN_AS_NODE=1`，Electron 自带 Node 24.22.3），profile 用 `web`（`desktop` profile 只能由 Electron 启动；网页端 profile 加载同一份插件客户端产物），一次性 `$DSH_HOME` 副本；聊天与删除检查另用临时 `DSH_CHAT_MANAGER_ROOT`，不碰实盘聊天树。浏览器为 headless Chrome。

- **侧边聊天转录（本次修复）**：修复前 `accept19` 红在「the tab shows the inherited transcript」：标签页、banner、输入框都在、console 零错误，但转录空白，与用户报告一致。修复后 `accept19` **32 条全绿**（夹具文本由 `ACCEPT_PARENT_TEXT` 指定，历次用过 `只回复数字 7`、`你好`、`测试：你好`；新增「回信可见」与「主区转录仍显示夹具文本」两条断言——回信正文里约定的计算结果出现在转录里，不是只看完成标记），父日志逐文件字节不变、隐藏与搜索检查照旧。
- **会话栏聊天**：`accept7-row-menu-delete` 在 0.3.0-rc.2 隔离宿主上 **PHASE1 ALL PASS**；它自建聊天夹具（新建聊天、真实发送 `hi`、等回合结束与日志稳定、行菜单与删除）。此前手工复查另观察到「新建聊天」→ `ensure-date-folder` 200 → 新会话行与输入框出现、聊天区行标题更新、`.dsh-chat.json` 在临时聊天根下登记了该会话的文件夹（`chat-session`），零 console 错误。
- **删除会话**：`accept7-row-menu-delete`（Phase 1）0.3.0 隔离宿主全绿：行菜单 6 项（含「新建侧边聊天」与「删除会话」）可点，确认后 `/api/chat-manager/delete-session` 200、日志目录消失、工作区账目与置顶集摘除、同工作区其他会话与归档集合不变、聊天文件夹保留、无整页刷新、刷新后行仍隐藏、零 console 错误；归档页的「删除」由 `accept3-settings` 的破坏性分支覆盖。重启持久性由 `accept7-phase2` 补验：重启后行为仍缺失、日志目录未复原、无 console 错误、非空白行仍带动作条。
- **已归档会话**：设置面板（0.3.0 用 Ctrl+Alt+Comma 打开）的「已归档会话」列出真实标题与相对时间；`accept3-settings` 平铺 12 条 + 至多 11 条分支断言全绿（含 `ACCEPT_DESTRUCTIVE=1` 的破坏性分支，删除前核对 Host 的 `dshRoot`）。归档→设置列表→恢复的整条 UI 路径由 `accept8-restore` + `accept8-phase2` 在 0.3.0 隔离宿主上补验：Phase 1 含「设置面板已打开」断言，Phase 2 断言宿主重启时刻已变；账本与归档集合往返一致、日志文件名与字节数未变、行回到聊天区且不触发归档提示。
- **侧边聊天关闭与引用**：关标签页→确认（「删除侧边聊天？…主会话不受影响」）→取消后标签页回来、登记不变，确认后登记与日志目录都消失；主会话选中文字时浮动条两颗按钮齐全，「侧边聊天中引用文本」创建新侧边聊天并把选中文字预填进输入框（不自动发送），零 console 错误。
- **设置页探针修正**：0.3.0 外壳没有 `aria-label="设置"` 按钮，`accept3-settings` 与 `accept8-restore` 都改为发平台的 Ctrl/Cmd+Alt+Comma；破坏性分支原先取第一个 `[role=dialog]` 会点到设置面板里的「删除」行按钮，改为取屏上最上层、带「取消+删除」的确认框；删除前还要求显式 `DSH_CHAT_MANAGER_ROOT` 并核对 Host 的 `dshRoot`，否则拒绝删除。

本轮未重跑 0.3.0 的 `accept6-*`（设置页删除的重启持久性）；行菜单删除与归档恢复的两阶段本轮已补验（见上）。0.3.0 的兼容结论限于本节的探针；其他 0.2.x 历史探针未在 0.3.0 重跑。

本轮没有重跑 0.2.2-rc.5：旧版 `sessions.retain` 只解构 `{ source, signal }`，`conversation.content` 也会忽略多出的 `onWorkspaceSelected`，所以这些新增字段不改变旧运行时；rc5 的回归依据仍是下面的历史记录。

## 历史全绿记录

- 0.2.1 时代的隔离宿主：`accept2-regress` 8 条、`accept3-boot-chat` 12 条、`accept3-routes` 8 条、`accept3-menu-pin-hover` 16 条、设置页探针（平铺 + 分支，本轮实跑共 18 条）全绿。
- 0.2.2-rc.5 隔离宿主：`accept14-layout`（30 条）、`accept2-regress`（8 条）、`accept3-boot-chat`（12 条）、`accept3-routes`（8 条）全绿；`accept15-add-workspace` 的 plugin / builtin 两个组合全绿。
- 侧边聊天（同一 rc.5 隔离宿主）：`accept19`（29 条）、`accept27`（11 条）、`accept28`（16 条）全绿；`accept21` / `accept22` / `accept23` / `accept26` 的断言在修掉探针自身缺陷后全绿（缺陷与覆盖见上节）；`accept25` 在崩溃前到达的断言全绿（最后一步的级联由 `accept26` 覆盖）。2026-12-11 的字段修复轮改了 `accept21` / `accept22` / `accept25` / `accept27` 与 `accept19`（新增闪行观察）；2026-12-12 的复审轮在一次性 `$DSH_HOME` 副本 + 同一个夹具聊天根上重跑了它们（夹具是会话栏里的合成会话，不是原始真实会话）：`accept19` 补建了它写死的 `只回复数字` 夹具后 **30 条全绿**、`accept27` **12 条全绿**、`accept29` **10 条全绿**（含新增的「创建前后聊天根清单不变」）；`accept21` 24/28、`accept22` 7/10、`accept26` 10/12、`accept28` 8/10 仍红，逐条核对后均为合成夹具/时序假设而非产品回归：
  - 引用块断言 `composerText.startsWith('>')`：rc.5 的 lexical 引用 chip 的 `innerText` 不含 `>`（同一行为下 `accept22` 的「composer holds the selected text」也读到纯文本）；探针未改，因为这需要按 chip DOM 重写断言。
  - 工作区行不可见：探针要求「工作区路径下的会话行」，夹具把聊天区会话挂进了工作区，平台按 cwd 过滤后不显示；不是侧聊代码路径。
  - `accept26` 的批量关闭期望一次关两个，但两个标签时「关闭其他」只关一个；它与随后的级联提示断言因此在同一旧快照窗口里读到 1 个而不是 2 个（真机截图轮的删除确认显示了「同时会删除该会话的 1 个侧边聊天」，说明提示本身有数据时正常）。
  - `accept28` 的「运行中回合」依赖 mock 模型回复得足够慢以出现「停止生成」，mock 秒回时看不到；不是 409 路径回归。
  - 边界：探针脚本里的这些断言仍是旧夹具时代的写法，下一轮要么补夹具、要么按 rc.5 的引用 chip DOM 重写；在那之前不要引用「全部全绿」。
- `accept10` 的双阶段与 `accept11` 的 A–E 形状在隔离目录上跑过；`accept12` 的正反对照见上。
