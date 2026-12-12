# 01: 术语改名：侧边栏 → 会话栏

**What to build:** 把本插件左列（「工作区」区 +「聊天」区）在所有文档、注释与唯一一处 UI 文案里改称「会话栏」，官方侧边栏继续叫「侧边栏」；领域词汇表补齐新增术语。只改词，不改行为、不改任何标识符。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] GLOSSARY 新增「会话栏」「侧边栏」「侧边聊天」「侧边聊天会话」「分叉点」五条，并把它自己既有条目里指代本插件左列的「侧边栏」全部改「会话栏」
- [x] README、AGENTS.md、docs/agents、docs/adr 中指代本插件左列的表述改为「会话栏」；指官方侧边栏的保留「侧边栏」；指 DSH 左列外壳（品牌、设置/账号入口那层）的改写为「DSH 左栏」
- [x] 唯一一处受影响 UI 文案（归档确认里的「侧栏筛选」）改为「会话栏顶部筛选」，zh/en 同步
- [x] 代码注释同步；无任何标识符、槽名、服务名、路由、localStorage 键被改名
- [x] `npm run verify` 全绿
- [x] 全仓搜索「侧边栏」，剩余每一处都指官方侧边栏或 DSH 左列外壳，并在交付说明里列出该清单

**交付：** GLOSSARY 增补五条并修正既有指代；README / AGENTS / docs/agents / docs/adr 与 `.scratch/chat-manager/spec.md` 同步；唯一 UI 文案（`archive.confirm.desc`）zh/en 改为「会话栏顶部筛选」。`npm run verify` 全绿。全仓剩余「侧边栏」只出现在 GLOSSARY 的词条定义与 `_Avoid_` 清单、AGENTS 的能力描述、README 与 `docs/agents/side-chat.md` / `probes.md` 中指**官方右侧栏**的句子，以及 `.scratch/accept-report.md` 这份历史验收记录里（历史记录不改写）；其余新增文档里的近义词「右栏 / 右侧栏」已在 2026-12-11 一并改为「侧边栏」。
