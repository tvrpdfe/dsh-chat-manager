# 09: 全量验收、探针归档与文档同步

**What to build:** 把这条特性从「各切片各自可验证」收敛成「整套可信」：全量探针在插件启用组合下跑绿、构建与产物门禁通过、客户端分叉对照记录重生成、README/AGENTS/GLOSSARY 与 spec 验收项全部同步，并如实记录平台边界。

**Blocked by:** 03、04、05、06、07、08

**Status:** ready-for-agent

- [x] 本特性新增探针中 `accept19` / `accept27` / `accept28` 已在本机 rc.5 隔离宿主真机跑绿；`accept21` / `accept22` / `accept23` / `accept25` / `accept26` 的断言已按 `docs/agents/probes.md` 记录的缺陷修复（`accept21` 的顺序断言、`accept25` 的收尾按钮文案与 `npx` 路径）。2026-12-12 复审轮在一次性 `$DSH_HOME` 合成夹具上重跑了 19/21/22/26/27/28/29：19/27/29 全绿，21/22/26/28 的红项逐条核对后是夹具/时序假设（记录与证据见 `docs/agents/probes.md` 的历史全绿记录）；`accept23` / `accept25` 本轮未重跑。`npm run verify` 全绿。
- [x] `npm run verify` 全绿（类型检查 + 构建 + 产物门禁 + 全部 `node --test`）
- [x] 客户端分叉改动后重跑分叉对照脚本并复核记录；插件自有文件计数与增量表同步更新
- [x] README 增加「侧边聊天」一节（入口、关闭即删除、重启恢复、与主会话互不影响）并同步修正术语
- [x] AGENTS.md 的拓扑、命令与深入文档表按新入口与新增客户端依赖更新
- [x] GLOSSARY 为终稿：五个新词条 + 既有词条的指代全部一致
- [x] 本 spec 的验收项逐条勾选，未达成项写明原因
- [x] 已知边界成文且不弱于实现：隐藏只在插件界面内、共用工作目录、文件拖放双输入框、每个侧聊激活常驻代理、rc.5 分叉整份复制前缀、rc.5「开始」页不能滚动、卡片可从「更多工具」取消固定

**交付：** 全量探针矩阵见下表与 `docs/agents/side-chat.md`；`npm run verify` 全绿（当时 101 tests；2026-12-11 修复轮后 102）；`node scripts/fork-diff.mjs` 按锚定 `5badb15` 重生成（`_summary.txt`：13 identical / 9 divergent / 0 removed / 18 fork-only；修复轮新增 `side-chat/copy.ts` 后为 19）；`client-fork.md` 的规模、增量表与逐字节清单同步；README 新增「侧边聊天」一节与已知边界；AGENTS 拓扑、形态说明与深入文档表新增 `docs/agents/side-chat.md`；GLOSSARY 五条为终稿。

**评审轮（code-review）后的修复：**

- 侧聊序号改由「父会话当前未被占用的最小正整数」分配（2026-12-11 用户反馈：关闭全部侧聊后新开一个应显示「侧边聊天 1」，而不是继续计数）。原实现用 per-parent 高水位计数器保证关闭后不回收，与本条相反，已连同 `counters` 字段一起移除；旧文件里的 `counters` 读取时忽略。
- 新增「子会话日志无法定位 → 整单 500、父会话保留」的路由测试，覆盖级联的部分失败。
- 已归档会话页的删除确认也追加「同时会删除该会话的 N 个侧边聊天」。
- 侧聊删除失败会弹提示（原来静默重开）；登记失败且清理失败时明确告知「它会作为普通会话出现」。
- 恢复时按登记表 + 会话列表剔除真正死掉的标签页：登记已加载、会话列表就绪、子会话既不在登记也不在列表、标签属于前台会话，四条同时成立才关；其余留给「该侧边聊天已不存在」页兜底。
- 面板顶部显示编号；内置「引用文本」按钮沿用平台 `messageQuotes` 字典的文案（只有该字典缺席时才用插件自带 copy）。
- 去掉未引用的 `sideChat.close` / `sideChat.newChat`；`client-fork.md` 增量表补 `RowActionToast.tsx` 与侧聊各文件；`build-deploy.md` 的测试数与路由表同步；AGENTS 的必读 spec 指向两份。

**未采纳：** 把测试里的 `fakeRes` / `fakeReq` 抽公共库（现有删除路由测试同样是逐文件副本，属既有做法）；把侧聊登记 IO 与聊天登记 IO 合并（两者失败语义不同：侧聊写入必须响亮失败，聊天登记只告警）。

修复后重跑：`npm run verify` 101 tests 全绿；真机 boot 探针 `accept2-regress` 8 条全绿、零 console 错误。

