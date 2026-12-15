# 真机验证

触发：改完浏览器半或宿主半要跑探针；准备隔离验证实例；探针红绿存疑；新增或修改探针。每个探针守什么、断言什么，见 `probes.md`。

## 运行方式

真机验证用 headless Chrome（`$DSH_CHROME` 可覆盖路径），共享 `tools/cdp-lib.mjs`（启动/连接/求值/清理——等 stderr 管道关闭后删临时 profile，检查 `%TEMP%\dsh-cdp-*` 残留为 0）。探针脚本放在 `.scratch/`，**每个探针都必须有断言**：共享 `accept2-lib.mjs` 导出 `check(name, ok, detail)` 与 `finish(label)`（打印 `PASS/FAIL` 摘要并把失败变成 `exitCode 1`）。观察式探针不能只打印观察值就退出 0。

## 隔离验证实例（`$DSH_HOME`）

**验证实例必须与实盘宿主隔离 `$DSH_HOME`（已踩过一次）**。`DSH_HOME` 是受支持的覆盖点（`resolveDshHome`：显式配置 > `DSH_HOME` > `~/.dsh`）。

做法：

1. 把 `~/.dsh` 复制成一次性副本：`robocopy <源> <副本> /E /XJ`（跳过 reparse point）。
2. 随后把该 profile 的 `node_modules` 下每个被跳过的 junction 按原名重建（`web` profile 有 `dsh-chat-manager` 与 `@dsh-external/dsh-super-injector`；`cmtest` 只有 `dsh-chat-manager`）。
3. 启动：`DSH_HOME=<副本> dsh --profile <profile> --port 3199 --no-open`（0.2.2 的探针用 `cmtest`；0.3.0 用 `web`，见下）。

**验证实例的 CLI 必须 ≥ `0.2.2-rc.5`**：布局探针依赖 0.2.2 外壳的 `[data-sidebar-scrollport]` 与 scroll-state 容器，用本机全局的旧 `dsh`（`0.2.0-rc.2`）跑只会得到「布局元素都找不到」的假红。没有 rc5 CLI 时用 `npx -y @deepseek-ai/dsh@0.2.2-rc.5 --profile cmtest --port 3199 --no-open`，并把启动行打印的**带 `?token=` 的 URL** 交给探针——裸地址返回 401 `dsh web authentication required`（本轮踩过）。

2026-12-15 起也可直接用桌面端安装目录里的 0.3.0-rc.2 CLI 起隔离宿主（Node 24.22.3 由 Electron 提供，满足 0.3.0 的引擎要求）：`$env:ELECTRON_RUN_AS_NODE='1'; & $env:DSH_NODE_EXECUTABLE "$env:DSH_INSTALL_DIR\lib\bin.js" --profile web --port 3199 --no-open`。`desktop` profile 只能由 Electron 启动，CLI 用装了插件的 `web` profile，加载同一份插件客户端产物；本机 `cmtest` 副本在 0.3.0 下会报 account/Cordis inventory console 错误，要求零 console 错误的探针不要用它。探针的隔离 `DSH_HOME` / `DSH_CHAT_MANAGER_ROOT` 规则不变；0.3.0 的兼容复查记录见 `probes.md`。

因为 storages/sessions 都在副本里，删除、归档、账目写入只落在副本上，实盘 `~/.dsh` 逐字不变；`.credentials.yaml` 也随副本走，模型轮次照常可用。

探针脚本一律用 `process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')` 解析 home（读盘式的判断都是这种写法），而**会改动账本或拿本 home 的文件当判据的探针必须把 `DSH_HOME` 当硬闸**（未设即 exit 2，不启动浏览器）：`accept6-delete-durable`、`accept7-row-menu-delete`、`accept7-phase2`、`accept8-restore`、`accept9-live-guard`、`accept9-phase2`、`accept10*`、`accept13-delete-ui`、`accept3-settings` 的 `ACCEPT_DESTRUCTIVE=1` 分支（另要求 `DSH_CHAT_MANAGER_ROOT` 并核对 Host 的 `dshRoot`），以及全部侧边聊天探针 `accept19` / `accept21`–`accept23` / `accept25`–`accept29`（它们会写 `<DSH_HOME>/dsh-chat-manager/side-chats.json`）。没有这道闸，它们会去读实盘 `~/.dsh` 的账本与日志目录，把实盘状态当成验证实例的结果（历史上 `accept6`/`accept7` 就是这样，误配时会给出假红或假绿）。

`accept25-restart` 自己起停宿主，所以要显式给 `DSH_BIN`（指向 `dsh` 的 `lib/bin.js`）与 `DSH_CHAT_MANAGER_ROOT`（它会给级联夹具一个隔离聊天根），profile 用 `DSH_PROFILE`（默认 `cmtest`；一次性 home 里装的是哪个 profile 就指哪个）——不要再把本机 npx 缓存路径写死。

**绝不要两个宿主共用一个 `$DSH_HOME`**：`storage-json` 以内存为准、只在打开时读一次盘，两个进程会互相覆盖对方的写入（历史事故：验证实例里的写路由把真实会话从工作区账目里 detach）。

聊天根（`文档/DSH`）由系统 Documents 派生、不随 `DSH_HOME` 隔离，探针只能对自己创建的那一个聊天文件夹动手，事后清理。**需要覆盖聊天根本身时用 `DSH_CHAT_MANAGER_ROOT`**（只接受绝对路径；只对这个验证实例生效，实盘聊天树一字不改——`accept10` 就是靠它把"父目录缺 `CREATOR OWNER`、新文件夹只继承 Modify"这一致病形状搬进探针自建的隔离根）。

## 夹具与断言的七个坑

（前三个已修在共享 harness 里。）

1. 一个**刚启动的隔离实例**要 30s 级才会画出第一行，`accept2-lib.waitForApp` 的等待预算现在默认 90×2s。
2. 它的存活判据曾经是「正文 >200 字符」，而一个确实渲染好的实例正文只有 187 字符——判据是「有行 **且** 有文本」，**不要**再引入固定字符数下限。
3. 全新浏览器 profile 没有持久化的展开状态，**工作分区默认折叠**、工作区区域可能一行都不渲染，而 DSH 会**复用**同日期文件夹里已有的空白聊天（对当前空白聊天点「新建聊天」不会产生新会话）。所以取行要**跨两区**取「有动作条的行」，要空白聊天就直接取聊天区里那行没有动作条的当前行。
4. **依赖「行仍有日志」的探针必须显式过滤「日志仍在磁盘」的行**：删除类探针删掉的会话，其行只在自己浏览器 profile 的墓碑里消失，宿主基线要等重启才不再列出它——`accept8` 因此按 `dirsOf(id).length > 0` 选夹具（本轮踩过一次：它选中了 `accept7` 刚删掉的会话）。
5. **收尾清理必须在关闭浏览器之后**：`ensure-date-folder`（它会 `mkdirSync(recursive)` 出日期文件夹、必要时连整个聊天根一起）由「新建聊天」与无参「新建会话」路由触发，而这些请求可能在探针清理之后才落地——迟到的客户端请求会把刚删掉的日期文件夹重建出来（本轮观察到两次残留，`accept10-phase2` 因此是「关浏览器 → 删 → 等 700ms 复检 → 又出现就再删一次」，并把 `reappeared` 打进检查详情）。**注意**：页面加载期并不调用该路由（唯一调用点是「新建聊天」与无参新建会话路由），所以这条坑只在探针自己点过新建聊天/新建会话、或页面里还挂着一个未完成的聊天流时成立。
6. **「数对话框」要按可操作性数，不按元素数**：设置面板**本身就是**一个 `[role=dialog][aria-modal=true]` 的容器（它铺满视口、内含归档行与它们的 恢复/删除 按钮和一个 关闭），平台的 `Modal` 关闭后也把容器留在 DOM 里；于是「按元素数数确认框」会数出 2 并让「取消后应为 0」永远失败。确认框要靠**只有它才有的东西**识别：同时带 `取消` 与 `删除` 两个按钮、且确实在屏上（有非零盒子）。
7. **置顶行的位置要在「有动作条的行」里断言**：内置规则把**当前空白会话**提到分组最前（它没有动作条），所以 `[PIN]` 行通常排在第二——`accept3-menu-pin-hover` 因此先给行打上 `[blank]` 标记，再断言「置顶行是第一个可操作行」。另外：`evaluate` 的模板字符串里**不能写反引号**（会提前结束模板，页面代码变成 Node 代码——本轮就因此得到过一次 `ReferenceError: blank is not defined`），注释里也一样。

## 在 0.2.2 外壳上，两个老探针红不是回归

2026-11-22 实测（rc5 隔离宿主）：

1. `accept3-settings` 找不到 `aria-label="设置"` 的按钮——0.2.2 把设置入口收进 DSH 左栏「更多」/账号菜单，页面文本里连「设置」二字都不出现（实测 `bodyHasSettingsText=0`）；0.2.2 也注册了 `settings.open`（Web 默认 Mod+Alt+Comma），当时探针只找按钮所以红，后来补的快捷键兜底就是补这个缺口，但本轮没有重跑 0.2.2。
2. `accept3-menu-pin-hover` 报「no workspace row fixture」——它的夹具要求「工作区区域里的非空白**会话行**」，而本机 home 的会话全部是聊天会话（`cwd` 在聊天根下、已按 `excludedSessionIds` 从工作区区域排除），工作区区域只剩**工作区分组行**、没有会话行（实测 `[data-row-key^="session:"]` 共 4 行、**0 行**在工作区区域；同一宿主上 `accept14` 仍能量到工作区落座的 `.list` 有 190px 内容，那 190px 是分组行）。

`accept3-menu-pin-hover` 仍需新外壳夹具，`accept3-settings` 的快捷键兜底也需在 0.2.2 上复跑才算判据；在那之前它们的红不得计作回归。同一轮在同一个宿主上 `accept14-layout`（30 条）、`accept2-regress`（8 条）、`accept3-boot-chat`（12 条）、`accept3-routes`（8 条）全绿。

## 探针基建里有意留下的两处未修

（本轮审查记录在案，属"改 working 的探针基建"、留待下一轮。）

1. `accept7-row-menu-delete` / `accept9-live-guard` / `accept9-phase2` 的收尾清理仍在 `await app.close()` **之前**（与第⑤坑的理想顺序相反）——它们删的是探针自己刚建的空聊天文件夹，观察到的最坏后果只是被迟到的客户端请求重建一次。
2. `accept2-lib.mjs` 的 CDP 连接/求值那一层与 `tools/cdp-lib.mjs` 有重复且已经分叉（前者不重试瞬时 websocket 失败），合并要重跑全部 round-2 探针。
