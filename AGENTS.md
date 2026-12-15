# dsh-chat-manager

DSH 插件（Web UI 与桌面端通用）：会话栏「工作区 / 聊天」双区域、聊天文件夹、会话删除/归档、侧边聊天。浏览器半是内置 `ui-workspace` 的 TS/TSX 分叉。

开工前读 `GLOSSARY.md`、`docs/agents/`、`.scratch/chat-manager/spec.md` 与 `.scratch/side-chat/spec.md`；命名时序见 `docs/adr/0001-chat-folder-naming.md`。

## 形态

- 仓库根即插件包（只有一份 `package.json`）。源码：宿主 `src/index.ts`、`src/win-folder-access.ts`、`src/shared/`；浏览器 `src/client/`（ui-workspace 分叉 + addon + `side-chat/`）。产物：`lib/index.js`（`/api/chat-manager/*`）、`lib/client.js`（`window.__ModuleLoader__.load` 工厂）。
- `cordis.patch.yml` 禁用内置 `ui-workspace`、插入 `ui-chat-manager`；`dsh plugin add/install` 写 profile 的 `dsh.profile.bundles`。Web/桌面端各用各的 profile（`web`/`desktop`），用哪个装哪个；`desktop` 只能从桌面端「插件」页装卸。
- Web UI 安装用 `dsh plugin add "link:<仓库根>"`；改仓库即生效，**不要复制文件到 profile**。
- `engines.dsh >= 0.2.2-rc.5`；分叉锚 `5badb15`（0.2.1-alpha.1），构建期类型包仍对齐 0.2.2-rc.5；运行时已适配并实测 **0.3.0-rc.2**（会话 facet 等兼容缝见 `docs/agents/side-chat.md`、`docs/agents/client-fork.md`）。
- 侧边聊天是插件自有状态：登记表 `<DSH_HOME>/dsh-chat-manager/side-chats.json`，布局在浏览器 localStorage；改前读 `docs/agents/side-chat.md`。

## 构建与验证

- `npm install --legacy-peer-deps`（普通 install 会 ERESOLVE）。
- `npm run verify` = typecheck + build（含 `verify-bundle.mjs` 门禁）+ `node --test "test/**/*.test.mjs"`；测试读 `lib/` 产物，必须排在 build 之后。
- 生效：浏览器半重建后重启 dsh + Ctrl+F5；宿主半重启 dsh 进程。

## 开发循环

1. 需求/验收变更先写进对应 spec（`chat-manager` / `side-chat`），必要时同步 `GLOSSARY.md` 与本文件。
2. 改 `src/`。
3. `npm run verify` 全绿（提交前必须）；再 `node --check lib/index.js lib/client.js`。
4. 真机验证：隔离 `DSH_HOME`，跑覆盖改动的探针（`docs/agents/verification.md`）。
5. 改 `src/client/` 或槽契约：重跑 `node scripts/fork-diff.mjs` 并复核记录（`docs/agents/client-fork.md`）。

## 深入文档

| 触发 | 文档 |
| --- | --- |
| 客户端分叉 / 同步上游 / 槽条目 | `docs/agents/client-fork.md` |
| 构建、门禁、CSS、部署 | `docs/agents/build-deploy.md` |
| 真机验证 / 探针 | `docs/agents/verification.md`、`docs/agents/probes.md` |
| 删除会话路由 | `docs/agents/delete-session.md` |
| 侧边聊天 | `docs/agents/side-chat.md` |
| Windows 文件夹 ACL | `docs/agents/windows-folder-access.md` |

## 硬约束

- 验证实例用一次性 `$DSH_HOME` 副本；**两个宿主绝不共用一个 `$DSH_HOME`**（storage-json 会互相覆盖）。会改账本的探针未设 `DSH_HOME` 即 exit 2。
- 写 store 的 effect 依赖不能读该 store 的派生值（自馈环 → React #185，会话栏空白）；改后必须跑 boot 探针。
- 0.3.0 的 Conversation 按引用声明：`sessions.retain()` 必须带 `facets: { conversation: true }` 才有转录（主视图与侧边聊天资源两处都带）；漏掉时页面没有报错，但转录空白（`docs/agents/side-chat.md`）。
- 分叉对照记录由 `node scripts/fork-diff.mjs` 生成，不手工维护；锚定 commit 不符会非零退出，改锚要同时重推 `client-fork.md` 的增量表。

## DSH 源码参照

检出 `F:\workdir\deepseek-harness`（本机参考副本，当前 0.3.0-rc.2；分叉锚 0.2.1-alpha.1，分叉运行时基线 0.2.2-rc.5），是内置行为与平台 API 的权威依据。

- 改分叉：组件树、CSS、菜单、状态机以 `packages/client/ui-workspace/src/client/` 为准；装载/外部化协议看 `packages/client/modules/` 与 `packages/client/tsdown.client.ts`。
- 调平台服务/排查行为：以对应包源码为准（`api/session-controller/src/client`、`api/workspace-controller/src/client`、`client/store/src`、`client/ui-slots`、`client/ui-session`、`workspace/workspace/src`、`session-query/session-query/src`）。
- 判断平台能力（如按 id 销毁会话）：先全文检索 API/事件/RPC；不存在就如实说明，并用平台约束内的替代方案。

## Agent skills

### Issue tracker

本仓库的 issue 与 spec 以 Markdown 文件存放在 `.scratch/<feature>/` 下。见 `docs/agents/issue-tracker.md`。

### Triage labels

五个规范 triage 标签（默认值）：`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`。见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文布局：根目录 `GLOSSARY.md` + `docs/adr/`。见 `docs/agents/domain.md`。
