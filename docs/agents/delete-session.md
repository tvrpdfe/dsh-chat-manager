# 会话删除（宿主半）

触发：改 `src/index.ts` 的删除路由、工件定位、活动闸门、账目清理、归档/置顶集合的清理，或排查「删除返回 200 但日志还在 / 重启后行复活 / 幽灵行删不掉」。客户端侧（槽条目、确认框、墓碑）见 `client-fork.md` 的插件增量表。

## 平台数据形状

`sessionPersistence.list()` 返回的是 **snapshot**（`{ header, revision, … }`），id 与 cwd 在 `snapshot.header` 上，**没有** `snapshot.id`；按 `snapshot.id` 过滤会永远匹配不到，删除静默变成空操作却仍回 200（`HostCtx` 里手写的服务形状一度也写错，类型门禁因此漏过）。`list()` 未命中时还要用公开 API `stat(id)` 复查一次，两道都查不到才能判定「平台不认识该会话」。

## 工件定位

**工件路径优先取公开的 `snapshot.location?.path`**（**0.2.2+**；开发类型现对齐 `0.2.2-rc.5`，类型里已有该字段；0.2.0/0.2.1 实机没有它，靠 `locate` 回退照常删除，所以回退不能删），只有它缺失且宿主暴露私有 `locate` 时才回退到 `locate(header)`（纯函数 `pickSessionArtifactPath` 钉住"公开优先、空串当缺失、两种失败可区分"）。只用私有钩子是审查轮修掉的缺陷：它在 0.2.x 的 JSONL 后端里是 `private` 方法，后端一改名删除就整体 500；反过来也别忘了 pending 会话的快照**没有** `location`（`stat` 对未落盘的会话只给 header+revision），所以 locate 回退不能删。两条失败文案要分开：「本 build 既无 location 也无 locate」与「钩子在但没给路径」。

`locate` 给的是**当前格式**的文件名（如 `session.v4.jsonl.zstd`）；`snapshot.location.path` 给的是后端此次选中的 `sourcePath`（迁移过的会话可能是旧世代，如 `session.jsonl.zstd`）。两者都只用于**定位会话目录**，持久化单位仍是**会话目录**（`<root>/<slug>/<session-id>`）：目录里还留着别的世代，只删那一个文件名 = 什么都没删，重启即复活。实现须校验 `path.basename(dirname(artifact)) === sid` 后再整目录删除，并在删除后 `existsSync` 复核。

## 删除前无条件 flush

**删除前无条件 `flush()`**（不只是「目录还不存在」时）：目录存在并不证明没有 pending 写入，活跃会话关机时的 flush 会把刚删掉的日志重新写出来。

## 失败的边界：一律 500

**删不掉/拿不出工件一律 500，绝不「告警 + 200」**，并且「平台不认识它」这一分支还要复查 `ctx.get('sessions')?.get?.(id)`（与注册表 `sessionKnown` 同源的公开读取）：宿主仍以活性句柄持有该会话时同样 500。

**边界要写准**（初版注释写错过）：jsonl 后端把「本进程创建但未落盘」的 pending 会话补进 `list()`/`stat()`，所以未落盘的活跃会话走的是**工件分支**、由那条老 500 拦住；本守卫真正覆盖的是「列表看不见但宿主仍持有」——工件在进程存活期间被带外删除、或工件头损坏/格式更高而被 `list()` 跳过。两者都必须 500（活跃写句柄能把工件写回来），文案统一带「重启宿主后重试」。只有「持久化列表没有 + 宿主内存也没有」的幽灵 id 才清账目回 200。因为客户端拿到 200 就会写墓碑隐藏该行，磁盘却仍有日志——界面与磁盘不一致，且墓碑永不清除。

## 活动闸门（顺序不能动）

解析工件（无副作用）→ POSIX 活体拒绝 → `waterfall('workspace/session-activity')` → 未确认回 **409** `{ error, active: true, activity }` / 已确认（`stopActivity === true`，严格布尔）`parallel('workspace/session-stop')` + 有界等待（4×250ms，探到空即退；jobs 的 `stopping` 也算活动，所以等待不是硬闸）→ `flush` → 删目录。

侧聊级联把「解析工件 + POSIX 拒绝」这两步对**全部子会话**重复一遍（只读、丢弃结果），然后才进活动闸门：闸门会停掉子会话的回合，而子会话自己的删除路由要等父会话这段跑完才会解析并拒绝 POSIX 活体——不先预检就会白停一次。

三条硬规则：

1. **闸门对工件分支与幽灵分支都要跑**（日志没了的会话仍可能挂着 job/schedule）。
2. 409 必须留在「工件解析 + flush + rm」那个 `try/catch` **之外**（那个 catch 把所有错误改写成 500）。
3. stop 失败 **fail-closed** 回 500（账本与日志都没动，可重试），宿主缺 `parallel` 而调用方要 stop 时同样 500（不能谎报已停止）；缺 `waterfall` 只告警按"无活动"继续（不能因为少一项改进就禁掉删除）。

**stop 之后的结算重问失败只告警继续**（stop 已落地，把它变成 500 会把已成功的停止谎报成"停止并删除失败"）；**首次**闸门抛错仍必须 500（不知道有没有活动，不能猜）。

## 账目清理：过滤视图不算证据

1. 对**每个**工作区无条件 `detachSession`——平台实体的 `sessionIds` getter 会过滤"持久化里查不到头"的 id，拿它当判定条件会让幽灵行永远留在 `workspace.json`（实体在记录不含该 id 时不写盘，代价≈0）。
2. 聊天登记要扫**聊天根下全部日期文件夹**，只对 `readRegistryFile` 读到 `ok` 且确实含该 id 的目录 `editRegistry`；`ok` 但不含的不写、`unreadable`/`corrupt` 只告警——删除不是修复，不能在删除路径隔离/重建一个共享文件；聊天根**存在但列不出来**时告警并跳过清理（仍 200：日志删除是主操作；根不存在是正常空答案，不告警）。

写入还必须带 `editRegistry(..., { onCorrupt: 'leave', onAbsent: 'leave' })`：规划读与重读之间文件变坏同样不改名重建（隔离重建是建档/命名路径的策略），文件被另一个宿主删掉也**不**重建成 `{ "sessions": {} }`（那个空表没人写过，还会把「已删除」变成「存在但空」）。两步合起来是 `planDeleteAccounting`。

## `/state` 的 `hostStartedAt`

`/state` 会下发 `hostStartedAt`（宿主进程启动时刻，`Date.now() - process.uptime()`）：阶段二探针靠它断言「这确实是另一个宿主进程」，否则同一条磁盘状态在没重启时也能全绿。客户端不消费该字段。

## 归档集合与置顶集合只走公开方法

归档集合与置顶集合只能走注册表公开方法（`workspaceRegistry.unarchiveSession` / `unpinSession`；删除路由第 ③/⑥ 步）：`setState`/`requireState` 是 TS 私有成员，运行时能调但绕过注册表操作写链（`enqueueOperation`），与并发的归档/置顶/工作区增删交错时会互相覆盖整份状态，极端时序还会把 `workspaceIds` 与表不一致的状态落盘，令下次启动 `validateStoredState` 直接拒绝启动。删除同时要摘置顶（否则 `workspace.json` 留悬空 id；该失败只告警，因为置顶排序的成员表由当前列表派生、悬空 id 惰性）。

## POSIX 与 Windows 的删除语义不同

差异只落在 POSIX（跨平台适配轮）。Windows 的写租约是**路径派生的命名内核信号量**、目录里没有锁文件，整目录删除即完整移除足迹；POSIX 的租约是 `<会话目录>/session.lock` 上的 `flock`（平台注释明言"harness 里没有东西会删活跃会话的锁文件"），而**整目录删除**恰恰是唯一阻止活跃写句柄重建日志的手段（追加路径 `open(path,'a')` 带 `O_CREAT`）。

所以决策抽成纯函数 `planSessionArtifactRemoval({ platform, live, artifactInSessionDirectory })`（`src/shared/removal-plan.ts`，未知平台按 POSIX 保守处理）：**非 Windows 且宿主仍持有该会话 ⇒ 500 拒绝**（文案说明锁文件就在待删目录里、给出"重启宿主后重试"），其余情形与既有目录/单文件路径**逐字相同**——Windows 因此永不进入拒绝分支。

POSIX 侧在本机（Windows）无法端到端验证，靠 `test/removal-plan.test.mjs` 的决策表 + "Windows 分支未被改动"的证据兜底。**POSIX 残余风险**：无法观测**别的进程**是否持有同一会话的 `flock`（不 import 平台私有的原生 flock 绑定），删除"本宿主不活跃、而别家进程在用"的会话仍会摘掉那个锁文件，Windows 侧不存在该问题。
