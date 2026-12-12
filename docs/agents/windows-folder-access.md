# Windows 聊天文件夹可预置性

触发：改 `src/win-folder-access.ts`、DACL 判定、`icacls` / `whoami` 调用、聊天日期文件夹的创建与启动扫描，或排查 `SetNamedSecurityInfoW failed (Win32 5): grantWrite(...)` 这类「聊天第一次受限工具调用就失败」。领域词汇见 `GLOSSARY.md` 的「可预置性」。

## 问题

`workspace-write` 沙箱预置会话工作区根（= 聊天日期文件夹）需要该目录上有有效的 `WRITE_DAC` **与** `WRITE_OWNER`；卷根 ACL 没有 `CREATOR OWNER` 项时（`E:\` 实测就是这样：只有 `Authenticated Users: Modify`），新建文件夹只继承 Modify——两项权利都没有，于是聊天第一次受限工具调用直接 `SetNamedSecurityInfoW failed (Win32 5): grantWrite(<日期文件夹>)`（用户实测日志的 L32 即此，报告 §14.1 有完整引用）。

## 读取与身份

插件在**创建时**（`ensure-date-folder`，会话启动之前）与**启动扫描时**（既有日期文件夹）确保这些文件夹对该用户**有效可预置**：读的是**安全描述符本身**——`icacls /save` 落一个 UTF-16LE 文件，DACL 用 SID 与权利表示（`D:AI(D;CI;DT;;;WD)(A;;FA;;;S-1-5-…)…`，沙箱自己写的 Low 标签 SACL 段在**同一行的 `S:` 之后，必须按顶层段标记切掉**），身份取自 `whoami /user`（本账户 SID）与 `whoami /groups`（令牌里全部 SID），两条都是 ASCII——因此**与代码页、与账户名是否非 ASCII 全都无关**。

旧实现用 `encoding: 'utf8'` 读 `icacls <dir>` 的清单再和 `USERDOMAIN\USERNAME` 做字符串比对：非 ASCII 账户名永远匹配不上，于是每次启动重写 DACL、重传播整棵子树，还把已经修好的文件夹报成失败；而且 `icacls` 把"拒绝全部权利"渲染成 `(N)` 而不是 `(DENY)`，旧解析器看不见它 ⇒ 假绿灯。

## 判定（`planFolderAccess`）

判定按 **ACE 顺序**做（Windows 的规则就是"第一个适用于该令牌、且携带该权利的 ACE 决定它"）：**deny 的 trustee 只要落在令牌的 SID 集合里就适用**（组 deny 是真阻断），而**只有本账户自己的 SID 才能证明"已可预置"**（过滤令牌里的组可能是 deny-only，组 allow 不作数；**后果**：完全控制只经组到手的文件夹仍会被补一条自己的 ACE——这是有意的保守方向，且**只写一次**，之后每次检查都会跳过；`.scratch/accept11-acl-deny-shapes.mjs` 的 E 组把这份代价量了出来）。

`planFolderAccess` 据此三分支：

1. 已可预置 ⇒ **不写**（`changed:false`）。
2. 被"本账户自己的 deny"或"继承来的 deny"挡住 ⇒ 写（`icacls <dir> /grant "*<sid>:(F)"`，**非继承**：DSH 只预置工作区根，可继承会把该账户的完全控制写到整棵聊天文件夹上；子树遍历本身不可避免——目录本就带着继承的可继承 ACE，平台文档说明这种 DACL 写会遍历后代。`icacls` 会把请求并进该 trustee 自己的 ACE，**所以本账户自己的显式 deny 会被它消解**——实测如此）。
3. 被**别的 trustee 的显式 deny**（组/Everyone 的完全拒绝）挡住 ⇒ **不写、如实报失败并点名那个 SID**（写 allow 压不过它，反复写只是白改 DACL）。

写完**回读**同一套判定，不确认一律 `ok:false`；读失败、读不懂（`D:NO_ACCESS` 即 NULL DACL——改写它会收窄访问、字段数不足、括号不配对）一律 fail-closed 拒绝改写。

## 看得见的边界

措辞不得强于实现。边界包括：

- ACL 之外的授权来源（令牌特权、完整性标签、`whoami /groups` 不列出的令牌 SID 如登录会话 SID）。
- 目录**所有者**身份本身（未单独探测，但对本检查关心的两项权利是冗余的：DSH 文档要求"所有者 + `WRITE_OWNER`"是因为所有者隐式持有 `READ_CONTROL`/`WRITE_DAC`，而这里直接验证 DACL 已把 `WRITE_DAC` 与 `WRITE_OWNER` 都授予本账户；所有权另外影响后代的 `CO` 替换与继承，不在本检查的作用范围内）。
- SDDL 里展不开的 trustee（占位符 `CO`/`CG`、代表**对象所有者**的 `OW`、域名相对缩写**一律按"可能挡住"处理**——安全的失败方向）。
- 条件/对象 ACE（`XA`/`OA` 计为"不授予"，`XD`/`OD` 计为 deny，审计类忽略）。
- "身份只解析一次且必须完整"：`whoami` 失败、超时、或**给不出一份可用的组列表**（空，或除完整性标签 `S-1-16-*` 外一个都不剩）⇒ **本次宿主进程内**一律按身份不可用处理（fail-closed：绝不用一个丢了组的令牌判"已可预置"，也不再为每个日期文件夹重探；代价是一次 whoami 卡住就整轮不修，只告警）。

`icacls.exe`/`whoami.exe` 走 `%SystemRoot%\System32` 绝对路径（不信任 PATH），不引入原生依赖、**不在 `src/` 里 import 平台私有包**。

## 失败语义

**失败不阻塞**创建或启动（`danger-full-access` 下本就不需要该 ACE）：只告警并把 `folderAccess: { ok, changed, skipped, detail? }` 随路由响应下发（`detail` 只在 `ok:false` 时出现；客户端仅 `console.warn`；不新增 toast 类型，因为 `RowActionToast.tsx` 等 fork 文件必须与上游逐字节一致）。

但 `icacls`/`whoami` 都是**同步**子进程：单次调用 10s 上限，且**预算由调用方传进 helper**（`ensureWindowsFolderAccess(dir, { deadline })`，剩余不足 500ms 时一个调用都不发）——启动扫描 30s（`CHAT_FOLDER_SWEEP_BUDGET_MS`）、`ensure-date-folder` 路由 10s（`CHAT_FOLDER_ROUTE_BUDGET_MS`），所以旧问题"30s 只是软上限、路由侧无上限"已消除：最坏是预算 + 一次在飞调用，路由也不再可能阻塞单个请求 30s。

`skipped: true` 只表示"平台不适用（非 Windows）"；目录缺失是**失败**，不是跳过。实盘 `E:\Documents\DSH\2026-08-16` 与 `2026-09-06` 就是被启动扫描修复的两个文件夹（报告里有前后 ACL 证据）。
