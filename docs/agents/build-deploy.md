# 构建、门禁与部署

触发：改 `scripts/build.mjs` / `scripts/verify-bundle.mjs` / `scripts/platform-seeds.mjs`、`package.json` 的 scripts 或版本门槛、`.module.css` 的类名、`cordis.patch.yml`，或排查「产物没生效 / 门禁报错 / 样式整张丢失 / 插件没被装配」。

## 命令

- 安装：`npm install --legacy-peer-deps`。`@deepseek-ai/cordis` 的 `cordis-plugin-loader` peerOptional 与 npm 严格 peer 解析冲突，普通 `npm install` 会 ERESOLVE 退出。
- `npm run build` = `node scripts/build.mjs`（esbuild：宿主 ESM + 客户端工厂形态 + `.module.css` 哈希类映射/样式注入）**+ `node scripts/verify-bundle.mjs` 门禁**。
- `npm run typecheck` = `tsc --noEmit`。devDependencies 的 `@deepseek-ai/dsh-*` 对齐 **0.2.2-rc.5**，仅构建期使用；客户端分叉锚仍是 0.2.1-alpha.1。运行时已适配 **0.3.0-rc.2**（新增平台字段通过运行期兼容对象传入，不做整体上游同步）。
- `npm run test` = `node --test "test/**/*.test.mjs"`，跑纯函数决策表，当前 105 个测试。
- `npm run verify` = `tsc --noEmit && node scripts/build.mjs && node scripts/verify-bundle.mjs && node --test "test/**/*.test.mjs"`，零错误才算过。
- 产物语法检查：`node --check lib/index.js lib/client.js`。

## 验证链的排序与测试接缝

**测试跑在构建之后**：`test/*.test.mjs` 从产物 `lib/index.js` 导入纯函数缝，`src/index.ts` 为此额外 re-export：

- `planSessionArtifactRemoval`。
- 删除的活动闸门/账目清理/工件路径决策：`pickSessionArtifactPath`、`planActivityGate`、`planDeleteAccounting`（`src/shared/delete-plan.ts`）。
- 宽态填充高度：`planSectionFillHeight`（`src/shared/fill-height.ts`）。
- 聊天文件夹提示词与首句触发的判定缝：`chatFolderSectionText`、`chatFolderState`、`chatFolderStateFor`、`chatPromptTrigger`、`SUBAGENT_ORIGIN`（`src/shared/prompt-section.ts`）。
- Windows DACL 判定的纯函数缝：`parseDaclSddl`、`evaluateDacl`、`planFolderAccess`、`pickSddlLine`、`parseOwnSid`、`parseTokenSids`、`hasTokenGroups`，以及 shell `ensureWindowsFolderAccess`（`.scratch/accept11-acl-deny-shapes.mjs` 探针要它）。

因为测试读产物，它们在验证链里必须排在 build 之后。

另有 `test/delete-route.test.mjs`：用假 ctx 驱动产物的 `apply` 直调删除路由，覆盖 409/停止/幽灵分支/`snapshot.location` 回退/跨宿主与损坏登记。它不碰真实注册表，真机仍以 `.scratch/accept*` 为准。

门禁会拒绝**过期产物**：任何 `src/**/*.{ts,tsx,css}`、`scripts/build.mjs`、`scripts/platform-seeds.mjs`、`tsconfig.json` 或 `package.json` 比 `lib/*.js` 新即失败并提示重建。门禁只认产物、不重建产物，所以 `npm run verify` 必须含 build——此前它只做 typecheck + 门禁，源码改动后可以对着陈旧 bundle 报绿灯。

## 产物门禁断言

`scripts/verify-bundle.mjs` 的断言（`npm run build` 已内置）：

- `lib/client.js` 的 require 集合全部落在平台种子词，**且源码里 import 的每个种子词都仍在 require 里**。种子表只有一份（`scripts/platform-seeds.mjs`，build 与门禁共用），两侧不可能各写一份而悄悄分叉；后半条是必需的——把某个种子词从外部表删掉会让 esbuild 内联该模块，require 集合**变小**，只判「子集」反而更绿。
- 种子词：`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-dockkit`。不含 0.1.x 图标/hook 名（`Icon*Outline16|20|14`、`IconFolderClose16`、`useSessionPendingInteraction`、`sessions.open(`）。
- **逐张检查每个 CSS 类映射**：成对读取 `var cssTextN` 与 `var classMapN`；哈希必须以 `m` + 6 位十六进制开头；**改名后的类必须出现在本表的选择器里**，且**不得残留未哈希的 `.local`**。「一张都没扫到」或「成对数量对不上」本身即失败——空扫不是绿灯。
- 工厂 id **等于 `package.json` 的包名**（平台按包名 stamp 并由 `client-modules` 校验，**不是** `cordis.patch.yml` 的行 id），且**该包名必须出现在 `cordis.patch.yml` 里**（`name: <包名>`，否则插件根本没被装配）。

## CSS 类名变换与哈希

**哈希类名固定以字母 `m` 开头**：纯十六进制哈希经常以数字开头，`.0x1abc_*` 是非法 CSS 选择器，整张样式表会被浏览器丢弃（历史教训，勿改回，门禁会拦）。

`scripts/build.mjs` 的 CSS 插件必须重命名选择器里的**每一个**类名。曾经的实现只重命名「前面不是单词字符」的类名，`.row.menuOpen` 里的 `menuOpen` 逃过重命名，于是元素拿到 `m…_menuOpen` 而样式表里仍写 `.menuOpen`——五条 `.menuOpen` 规则全死。可见后果：会话行的动作条在指针离开行的一瞬回落到 `display:none`，`Menu` 的锚点包裹元素随之失去盒子（矩形全零），而 portal 列表**每帧**按该矩形重新定位，于是打开的行菜单瞬间跳到视口左上角、再被 `closeOnPointerLeave` 关掉——鼠标完全点不到菜单项；`.selected` / `.archived` / `.dropBefore` / `.dropAfter` 等复合规则同时失效。`verify-bundle.mjs` 现在逐表断言「改名后的类必须出现在自己的样式表里」且「不得残留未哈希的 `.local`」，且**只判选择器位置**（注释与字符串在断言前被剥掉，否则注释里的类名会喂饱「必须出现」那条造成假绿），回退旧实现必然报错。

变换只改选择器：**注释与引号字符串被 parking 后原样还原**（注释里的 `Rows.tsx`、`content: '.rail'` 都不是选择器），`:local(...)`/`:global(...)` 按 CSS Modules 语义剥离包装；parking 顺序必须是「注释 → 全局 → 字符串」，否则嵌套占位符会在单次还原后残留字面量。

**产物 CSS 转储**：`node tools/dump-css.mjs [client.js 路径] [输出目录]` 把 `lib/client.js` 里成对的 `var cssTextN` / `var classMapN` 逐张还原成真 CSS 与类映射，写进 `.scratch/bundle-css/`（`sheet.css` / `classmap.json`，编号表带后缀），打印每张的字节数、类数与花括号配平；一张都没扫到即报错退出。**两个参数的默认值**按脚本自身位置解析（仓库根的 `lib/client.js` 与 `.scratch/bundle-css/`），所以不带参数时在任意 cwd 下都可用；**显式传入的路径按当前进程 cwd 解析**，要指别处就传绝对路径。它读的是**产物**，要看源码里的 `.module.css` 直接读 `src/`。

## 部署与装配

- 插件代码就在仓库根：源码 `src/`（宿主半 `src/index.ts`；浏览器半 `src/client/` = ui-workspace 分叉 + 插件 addon，侧边聊天在 `src/client/side-chat/`），产物 `lib/index.js`（ESM，webServer 路由 `/api/chat-manager/{state,ensure-date-folder,search-chats,register-side-chat,delete-session,restore-session}`）与 `lib/client.js`（`__ModuleLoader__.load` 工厂 bundle，仅 require 平台种子词）。**仓库根有且只有一份 `package.json`，不再有 `packages/` 这一层。**
- 部署路径按 `dsh plugin add "link:..."` 经 profile 的 `node_modules` junction → 仓库根目录：改仓库文件即对 dsh 生效，勿复制文件过去（验证用接缝：`dsh plugin --profile cmtest add "link:F:/workdir/dsh-chat-manager"` 后 `dsh --profile cmtest --port <P> --no-open`）。
- 装配：profile 的 `dsh.profile.bundles` 层栈含 `dsh-chat-manager`（由 `dsh plugin add/install` 按 `dsh.bundle` 声明自动 reconcile）。**已知陷阱**：reconcile 只为「本次 pnpm 运行里新增的依赖」追加层项；依赖已在 `dependencies` 里而 `bundles` 缺项时，重复 `add` 只报 `Already up to date` 而不会补层项——此时按插件管理器的写法手工把 `dsh-chat-manager` 补到 `~/.dsh/profiles/<profile>/package.json` 的 `bundles` 数组末尾。
- 补丁层 `cordis.patch.yml`（bundle patch）不再使用旧版的 `# (reload marker rN: ...)` 手工失效标记：0.2.x 的浏览器 bundle rev 由服务端按产物 mtime/ctime/size 重算，生效 = 重启 dsh + 浏览器强制刷新。
- 生效规则：浏览器半 → `node scripts/build.mjs` 重出 `lib/client.js` → 重启 dsh web（bundle rev 随启动图更新）+ Ctrl+F5；宿主半 → 重启 dsh 进程。

## 版本门槛

**`engines.dsh` = `>=0.2.2-rc.5`**。运行时已按桌面端安装包里的 **0.3.0-rc.2** 运行时实测（2026-12-15；隔离宿主用桌面端安装包的 CLI + `web` profile，详见 `probes.md`）：客户端外壳切到 React 19、会话转录改为按引用声明的 `conversation` facet、`conversation.content` Factory 新增必填的 `onWorkspaceSelected`。本插件用两代兼容的写法吸收这些缝（见 `client-fork.md` 与 `side-chat.md`），devDependencies 仍对齐 0.2.2-rc.5，`engines.dsh` 继续同时接受 0.2.2-rc.5 与 0.3.0-rc.2。

历史：0.2.3-alpha.2 的一次性整体同步已撤回（其提交仍可从 `C:\Users\CHEN\Desktop\dsh-chat-manager-0.2.3-sync.bundle` 或 git reflog 找回）。0.2.3 客户端依赖 `uiSession.sessionStatus` 服务与 `MarqueeText` 等新原语，rc5 只有 `uiSession` 上的同名属性；当时把代码和门槛抬到 0.2.3 会让 rc5 桌面端在 client-modules 引导期 pending。现在改为按 0.3.0-rc.2 的运行期缝增量适配，不再以 0.2.3 为基线做整体同步；0.3.0 新增的 `origin: 'side'` 不采用（见 `side-chat.md`）。
