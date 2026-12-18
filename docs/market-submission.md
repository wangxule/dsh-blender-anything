# 市场收录与投稿清单：awesome-dsh-plugin → dsh-market / DSH 插件页

> 调研快照：2026-12-18（Asia/Shanghai）。规则依据 awesome-dsh-plugin 的 `main` 分支：`contributing.md`、`scripts/lib/entries.mjs`、`scripts/check-submission.mjs`、`.github/workflows/pr-check.yml`、`.github/pull_request_template.md`；展示层依据本机 dshmarket 1.88.2 与本机 DSH 0.3.0-rc.3 自带 `dsh-doc` 参考（`references/host-plugin.md`、`references/plugin-details.md`、`references/dsh-version.md`）。规则会更新，动手前请以链接原文为准。
>
> 范围：只说明怎样让 dsh-blender-anything 被收录、怎样在 dsh-market 与 DSH 插件页上正确展示；不修改任何外部仓库。
>
> **发布状态（最近更新：2026-12-18 13:00 +08:00）**：GitHub 仓库已 public 并推送 `main`（HEAD `4f5a2bb`；阅读时以 GitHub 最新为准），topics、Release v0.1.0、tarball、README/locale/screenshots/验证记录均已发布。**已向 awesome-dsh-plugin 提交 PR [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208)**（fork 分支 `wangxule:add-dsh-blender-anything`，单文件 commit `cbd7fde`）。仓库创建于 2026-12-18 04:34:27 UTC，提交时不足 1 天，因此 Submission gate 的年龄检查需要等到 2026-12-19 04:34:27 UTC（12:34:27 +08:00）之后自动重跑；PR 正文已如实注明。详见 §6–§8。

**一句话**：向 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提一个只新增 `data/plugins/wangxule__dsh-blender-anything.yml` 的 PR（内容＝本仓库 [`market/awesome-dsh-plugin-entry.yml`](../market/awesome-dsh-plugin-entry.yml)）。合并后 dsh-market 自动读取同一份目录，**不要**向 dsh-market 提插件条目。

## 0. 一页结论

| 项 | 结论 |
|---|---|
| 投稿入口 | awesome-dsh-plugin 的 PR（不是 dsh-market，也不是 issue） |
| 新增文件 | `data/plugins/wangxule__dsh-blender-anything.yml` |
| 分类建议 | `tools`；备选 `skill`、`workflow`（理由见 §4） |
| 必须满足 | `dsh.bundle`；仓库创建满 1 天；`dsh-plugin` topic；描述与代码一致；只动自己这一条 |
| 发布状态 | ✅ 已发布：public repo `wangxule/dsh-blender-anything`（`created_at` = 2026-12-18 04:34:27 UTC，`main` HEAD `4f5a2bb`）；README/locale/screenshots/验证记录已推；topics 已设 7 个（含 `dsh-plugin`）；Release `v0.1.0` 与 tarball 已发；icon raw URL 200（16,617 B） |
| 提交 PR | ✅ 已开 [awesome-dsh-plugin PR #24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208)（单文件 `data/plugins/wangxule__dsh-blender-anything.yml`；fork commit `cbd7fde`），mergeable；仅仓库年龄项待 2026-12-19 04:34:27 UTC 后 gate 自动重跑 |
| 草稿 | `market/awesome-dsh-plugin-entry.yml`：`url` / `name` / `category` / `icon` / `description.en` / `description.zh` / `tarball`，无注释；含 tarball，**已随 `main`（`52a385d`）推送** |
| 可选未做 | npm 发布（2026-12-18 12:49 +08:00 registry 404）；不影响收录与 `tarball` 安装 |

第 1–3 步已完成；PR [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208) 已提交。剩余只有外部流程：**等待仓库满 1 天后 gate 自动重跑 → 过 CI 与人工评审 → 合并后 dsh-market 自动可见**（见 §8）。

## 1. 先分清三个地方

| 位置 | 它是什么 | 我们怎么进入 |
|---|---|---|
| **awesome-dsh-plugin** | 社区精选列表与唯一数据源：`data/plugins/*.yml` → 生成两份 README 和站点 → `https://awesome-dsh-plugin.com/plugins.json` | 提 PR 新增一条 YAML；这是唯一投稿入口 |
| **dsh-market（`dshmarket`）** | DSH 里的插件市场 app；打开时实时读取 `awesome-dsh-plugin.com/plugins.json` | 不投稿；条目合并后自动出现（dsh-market README 原话是 usually within a day） |
| **DSH 插件管理页 / 插件详情** | DSH 自身读取已安装 bundle 的 `locale/*.json` 的 `meta`、`./icon` 与 `meta.detail` | 随 npm 包/仓库发布；不是 awesome entry 的字段 |

dsh-market README 的 `Submit your plugin` 明确写着：*This repo is the market app, not the catalog.* 插件列表来自 awesome-dsh-plugin，要去 **那里** 提 PR（一条 entry），站点与 dsh-market 会自动跟上；**不要**给 dsh-market 提插件条目。

另有两个自动产物，不需要手动提交：awesome-dsh-plugin 的 `plugins.json` 目录，以及它的 format-1 索引（`https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`）。

## 2. 硬门槛（CI 自动检查 + 必做人工项）

来源：`contributing.md` 的 `Adding a plugin` / `What is enforced, and what a maintainer reads` / `What CI checks`，以及 `scripts/lib/entries.mjs`、`scripts/check-submission.mjs`、`pr-check.yml`。

| # | 检查 | 规则 | 本次做法 |
|---|---|---|---|
| 1 | 每个 PR 的条数 | 一个 PR **最多新增 3 条**；超过直接拒绝 | 只提 1 条 |
| 2 | 文件名 | 必须等于 `slugFor(url)`：`<owner>__<repo>.yml`；monorepo 用 `owner__repo--packages-x.yml` | `data/plugins/wangxule__dsh-blender-anything.yml` |
| 3 | 文件位置 | 必须正好在 `data/plugins/` 下一层；别处（`data/`、`data/plugins/data/plugins/` 等）会被静默跳过并判红 | 只放 `data/plugins/` |
| 4 | `url` | `https://github.com/owner/repo` 形态 | `https://github.com/wangxule/dsh-blender-anything` |
| 5 | `name` | 新投稿写 `owner/repo`；写成 `owner/repo` 时不得指向别的仓库（`#sub` 后缀是自由标签） | `wangxule/dsh-blender-anything` |
| 6 | `category` | 必须是 23 个 id 之一（见下） | `tools`，见 §4 |
| 7 | `description.en` | 必填、非空、单行；按 contributing 要求以句号结尾；内容必须属实、无营销词 | 已写入草稿 |
| 8 | `description.zh` | 可选；可选语言只有 `en` 与 `zh`（多余的 locale 报错） | 已写入草稿 |
| 9 | 其它字段 | 只允许 `url`、`name`、`category`、`description`、`icon`、`tarball`；未知字段（例如 `npm:`）会被拒绝；**不能写注释** | 草稿只含允许字段、无注释 |
| 10 | `dsh.bundle` | 仓库里某个 `package.json`（根或子包）必须声明 `dsh.bundle`；只声明 `dsh.client` 不行 | 根 `package.json` 已有 `dsh.bundle.patch: ./cordis.patch.yml` |
| 11 | 仓库年龄 | GitHub `created_at` 起 **≥ 1 天**（`MIN_AGE_DAYS = 1`）；没有 commit 数门槛；不满足时 CI 会自动重跑，等它过去即可，不要重开 PR | 建仓 → 满 24h 后再提 |
| 12 | 仓库状态 | 仓库存在、未 archived、不是 DSH 本体的 repo | 新 public repo |
| 13 | `icon`（可选） | 必须 https + GitHub 托管（`raw.githubusercontent.com` / `user-images.githubusercontent.com` / `camo.githubusercontent.com` / `github.com`）+ `png` / `jpg` / `jpeg` / `webp` 位图；**不收 SVG** | 草稿填 `assets/icon-180.png` 的 raw URL |
| 14 | `tarball`（可选） | 必须 https、GitHub Release 资产、`.tgz` / `.tar.gz` | 已填：Release v0.1.0 的 pinned-tag `.tgz`（见 §5.4） |
| 15 | 其它 CI | README 由 `data/plugins` 生成（不要手改）、`awesome-lint`、站点构建、stale-fork guard、entry 路径检查 | 只加一个 yml，不碰 README |
| 16 | `dsh-plugin` topic | contributing 的 Requirements 明确要求仓库带该 topic | 建仓后 `gh repo edit --add-topic dsh-plugin` |

允许的 category（`entries.mjs` 的 `CAT_IDS`，顺序即 README 顺序）：

`agi` `ui` `usage` `theme` `model` `identity` `session` `memory` `tools` `wsl` `browser` `vision` `voice` `docs` `skill` `workflow` `git` `notify` `dev` `security` `remote` `market` `fun`

补充规则（同样来自 contributing）：仓库要有真实可用的代码（占位 / 纯 README 不收）；项目要活跃维护（定期扫描会标记消失、归档或长期停更的条目）；描述只说功能，不带最高级和营销词；「不重复已有条目」由维护者人工判断，见 §4。

### 2.1 本地预检（可选）

在 awesome-dsh-plugin 的 fork 里把草稿复制到 `data/plugins/wangxule__dsh-blender-anything.yml` 后，可跑：

```sh
npm ci
node scripts/generate-readme.mjs   # 跑的就是 CI 的条目校验；失败会非零退出并指出原因
git checkout -- README.md README.zh.md   # 生成的 README 不要提交；yml-only 是推荐形态
```

`contributing.md` 还提醒：描述里出现 `: `（冒号加空格）必须给整段加引号，否则 YAML 会把它读成嵌套键——本仓库的草稿已用单引号包住。

## 3. 人工评审看什么

CI 通过只是**前置条件**，不是决定（contributing 原话：a green CI run is the precondition, not the decision）。维护者会读目标仓库，重点：

1. 代码是否真的做了描述里写的事，包括描述中的数字与 API 名称（例如写「四个 `blender_anything_*` 工具」就要能在 `src/` 里数到四个：`blender_anything_ingest`、`blender_anything_plan`、`blender_anything_run`、`blender_anything_review`；写 `blender-anything` skill 要真在 `skills/` 里）。
2. 分类是否合理（不合适会被维护者直接改，不会打回）。
3. 是不是真实可用的代码，而不是占位或空壳。
4. 是否被已有条目覆盖：同类的两个插件，先来的占位只是 tiebreaker——更好的或确实多做了东西的，可以收。
5. 源码里有没有可疑行为（混淆、凭据外传、奇怪的安装期行为）——收录不是安全审计。
6. PR 有没有改不该改的既有条目——只改自己这一条；不要手改生成的 README。
7. 是不是纯聚合包（只装别的插件、自己没有行为）——不是；dsh-blender-anything 自己注册工具与 skill。
8. 依赖是否指回原作者——本仓库没有第三方插件依赖。

被打回时维护者会打 `held: author` 标签：不是拒绝，也不是坏了。把修复推到**同一个分支**，然后留**一条**评论说明改了什么即可；标签不会自动摘，等人工重审。若 gate 的问题是「仓库 0.5 天大」，它会自动重跑，不需要推空提交，也不需要重开 PR。

## 4. 分类建议与已有 Blender 条目

### 4.1 建议：`tools`

四类候选在站点上的名字（`site/locales.mjs`）：`tools` = Tools & Capabilities，`skill` = Skills，`workflow` = Workflow & Automation，`vision` = Vision & Multimodal，`ui` = UI Enhancements。推荐 **`tools`**：

- 插件的主接口是四个 host 工具（`blender_anything_ingest` / `_plan` / `_run` / `_review`），随包 skill 是配合这些工具的工作流说明；对读者来说最直观的分类是「工具与能力」。
- 2026-12-18 的 README 快照里，提及 Blender 的 17 条中 **13 条是 `tools`**、4 条是 `ui`（这 4 条全是 .blend 预览/标注类）；所有最接近的建模条目（CheshireJCat/blender、sixtysevenlf/dsh-blender-plugin、STARDUSTLC666/dsh-blender-studio、JOJO-Adam/dsh-blender、pearjelly/deep-blend#bundle、RoderickWilliams/dsh-local-3d-studio）都是 `tools`。
- 一般不要选 `ui`（我们没有界面面板/预览 UI）或 `vision`（那是视觉模型能力类；我们只是消费 DSH 的 `read_image`，不提供视觉能力）。`skill` 与 `workflow` 也说得通；`contributing` 明说没有分类打回、维护者会挪到更贴切的分类，所以选最接近的即可，不必纠结。

参考数量（同快照 README 行数）：`tools` 2383、`skill` 590、`workflow` 1055、`vision` 273、`ui` 3231。数量只是背景，不是选择依据。

### 4.2 现有 Blender 相关条目（README 全文检索 `/blender/i`，17 条）

| 条目 | 分类 | 做什么 | 与我们的关系 |
|---|---|---|---|
| [439436269-ctrl/dsh-blend-preview](https://github.com/439436269-ctrl/dsh-blend-preview) | ui | 右栏预览 `.blend`（无头导出 GLB + WebGL 视口） | 只读预览 |
| [439436269-ctrl/dsh-preview-blender](https://github.com/439436269-ctrl/dsh-preview-blender) | ui | 同上，`.blend` 右栏预览 | 只读预览 |
| [adithyanraj03/dsh-blender-preview](https://github.com/adithyanraj03/dsh-blender-preview) | ui | Files 标签预览 .blend/.glb/.gltf/.obj 等 | 只读预览 |
| [iimaguest/dsh-blender-annotate](https://github.com/iimaguest/dsh-blender-annotate) | ui | .blend 预览 + 表面标注 | 只读预览/标注 |
| [CheshireJCat/blender](https://github.com/CheshireJCat/blender) | tools | 30 个建模/重建 skill + 13 个运行时工具 + 26 个 helper；reference fitting、渲染、校验、动画、导出 | **最接近的通用套件**；我们更窄：4 个工具，围绕证据计划与同参考对比 |
| [freeman745/dsh-janction-render](https://github.com/freeman745/dsh-janction-render) | tools | JANCTION Render 云 GPU 渲染（13 工具 + workflow skill） | 云端渲染，不是建模流程 |
| [JiuYue-sky/dsh-ww-auto-model-extractor](https://github.com/JiuYue-sky/dsh-ww-auto-model-extractor) | tools | 《鸣潮》角色 Blender 展示与 UE 交接 | 特定游戏素材管线 |
| [JOJO-Adam/dsh-blender](https://github.com/JOJO-Adam/dsh-blender) | tools | 无头 bpy 执行、渲染、glTF 导出 + 建模 cookbook skills | 执行层；缺 ingest/证据计划/对比闭环 |
| [pearjelly/deep-blend#bundle](https://github.com/pearjelly/deep-blend/tree/main/packages/deepblend/bundle) | tools | 可编辑产品配方、模型导入、预览、修订、PNG/MP4 交付（20 工具） | **相近的产品化建模**；基于配方/修订/工作台，我们基于 `build.py` + 证据 ledger |
| [RoderickWilliams/dsh-local-3d-studio](https://github.com/RoderickWilliams/dsh-local-3d-studio) | tools | 探测 Blender/COLMAP/ComfyUI 并选路线；Three.js 兜底 | 多路线编排；我们是固定的参考→Blender 流程 |
| [sixtysevenlf/dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) | tools | GUI 优先的直连 Blender：15 工具、228 op / 34 family | **GUI 直连与通用平台**；我们无头、无 addon、4 工具 |
| [STARDUSTLC666/dsh-blender-studio](https://github.com/STARDUSTLC666/dsh-blender-studio) | tools | 6 工具 + 9 skill 的工作台：渲染、Live Bridge、模板、QC、主题 | 大工作台；我们无 UI、无渲染农场/模板库 |
| [TianyiMa96/dsh-polymcrystal-blender](https://github.com/TianyiMa96/dsh-polymcrystal-blender) | tools | 晶体学 CIF/POSCAR/LAMMPS → Blender 球棍模型 | 领域专用 |
| [TreeCodeTyper/dsh-blender-mc](https://github.com/TreeCodeTyper/dsh-blender-mc) | tools | Minecraft 存档 → Blender 封面/动画 | 特定素材管线 |
| [WangAnran123/dsh-companion-starter#dsh-plugin](https://github.com/WangAnran123/dsh-companion-starter/tree/master/dsh-plugin) | tools | AI 伙伴起步套件（含 Blender 3D 等 40 工具） | 聚合 starter，不是建模专用 |
| [xuezuoys/dsh-blender-mcp-bridge](https://github.com/XuezuoYS/dsh-blender-mcp-bridge) | tools | 桥接 Blender MCP Add-on | 桥接层；我们不用 addon |
| [zojow123/dsh-solidworks-plus](https://github.com/zojow123/dsh-solidworks-plus) | tools | 连接 SOLIDWORKS，24 工具，可导出 Blender 可读 PLY | 另一个 DCC |

以上计数来自 2026-12-18 抓取的 `README.md`（5,925,388 字节，共 16,186 条插件行）。用 `reconstruction` / `image-to-3D` / `reference image` 等关键词另查到 52 条，但绝大多数是图像生成/预览类，与 Blender 建模不同类；真正相邻的只有上表的建模条目，以及 `act27/dsh-3d-model-studio`（模型预览）、`dhb861832993-star/pbr-render`（PBR 预览）、`Wuqiu-Ying/dsh-sculta-3d`（WASM 建模引擎）、`meshy-dev/meshy-dsh` 与 `VAST-AI-Research/Tripo3D-Plugin-dsh#plugin`（云端图生 3D）。

2026-12-18 的检索没有发现 `dsh-blender-anything` 的已有条目；GitHub 搜索 `dsh-blender-anything` 也为 0。

### 4.3 建议在 PR 正文写清的差异（英文，可直接改写）

```text
Add wangxule/dsh-blender-anything — reference-driven Blender modeling for DSH.

It is a narrow four-tool workflow around evidence: ingest turns videos and high-resolution stills into labelled contact sheets and detail crops; plan saves a confidence-graded evidence ledger; run executes a reproducible headless build.py and exports .blend/.glb with a report; review makes reference/render comparison sheets and checks the evidence state. A bundled blender-anything skill carries the workflow. No camera solving, no GUI addon or bridge.

Nearest existing entries: CheshireJCat/blender is a broad Blender production suite (30 skills, 13 tools, 26 helpers); pearjelly/deep-blend is an editable recipe/revision workbench; sixtysevenlf/dsh-blender-plugin is a GUI-first direct Blender bridge; STARDUSTLC666/dsh-blender-studio is a rendering workbench. This is a smaller loop that starts from reference media, records what is measured vs estimated vs guessed, and compares renders against the same references.
```

## 5. 展示层与安装体验（推荐，不是收录硬门槛）

### 5.1 DSH 插件管理页：locale / meta / detail / icon

DSH 在**不启用 bundle** 的情况下就会读这些（来源：DSH 0.3.0-rc.3 `dsh-doc` 的 `references/host-plugin.md` 与 `references/plugin-details.md`）：

| 项 | 要求 | 本仓现状 |
|---|---|---|
| `locale/en.json`、`locale/zh.json` | 含 `meta.title`、`meta.description`；title 用句首大写（sentence case） | 已有：title 为 `Blender Anything`（en/zh 同名），description 写明能力、配置、依赖、限制 |
| `meta.detail` | 可选；指向包内 `.md`（如 `docs/DETAIL.md`）；文档里**只放一行、一张图**；不声明就用 README 兜底；声明了却缺文件会显示错误而不是回退 | 已声明：en → `docs/DETAIL.md`，zh → `docs/DETAIL.zh.md`；两个文件各是一行 image，指向 `docs/preview.svg` |
| detail 限制 | 路径相对包根、用 `/`、不越界；默认 `detailMaxBytes` 1 MiB、单图 `detailImageMaxBytes` 5 MiB | 文件 119/112 字节、预览图 5,262 字节，远低于上限 |
| `./icon` | 导出 `./icon` 或在根 `package.json` 写顶层 `icon`（前者被导出优先）；SVG / PNG / JPEG / WebP 均可，≤ 256 KiB，须在包内 | `exports["./icon"]` → `assets/icon.svg`（1,804 字节） |
| `exports` 与 `files` | 必须导出 `./locale/*.json`、`./icon`；对应目录/文件要进 `files`，否则 npm 包会缺件 | 两项都有；`files` 含 `locale`、`docs`、`assets` |

验证方式：在 DSH 插件页打开本 bundle 的详情，中英文各看一次 `meta.title` / description / 详情图是否正常、有无 metadata 诊断；并且 `description` 里的能力与限制必须和 `locale` 一致。这部分只影响 DSH 自身的详情页，不影响 awesome entry 的审核。

### 5.2 两种 icon 不是一回事

| 用途 | 文件 | 规格 | 放哪 |
|---|---|---|---|
| DSH 插件行/卡片图标 | `assets/icon.svg`（`./icon` 导出） | SVG 可以，≤ 256 KiB | 随 npm 包 |
| awesome-dsh-plugin / dsh-market 商店卡片（entry 的 `icon:`） | `assets/icon-180.png` | **只收 GitHub 托管的位图**（png/jpg/jpeg/webp），约 96 px 显示，方形最好；SVG 与第三方图床会被拒 | entry 字段写绝对 raw URL |

草稿里的 icon URL：`https://raw.githubusercontent.com/wangxule/dsh-blender-anything/main/assets/icon-180.png`。本地文件 180×180 PNG、16,617 字节；已 push 到 `main`，2026-12-18 实测该 raw URL 返回 **HTTP 200**（Content-Length 16,617）。

### 5.3 截图：`screenshots.json` 放自己仓库

- 位置：仓库根、与 `package.json` 同目录，新增 `screenshots.json`；支持数组 `[...]` 或带 `screenshots` 字段的对象。
- 1–8 张（contributing）；路径相对该文件，不能以 `/` 开头、不能含 `..`；也可写 GitHub 托管 https 绝对 URL。
- 不要往 awesome-dsh-plugin 的 `data/screenshots.json` 加 key（旧的兜底文件，不再收新条目）。
- dsh-market 当前客户端限制：最多显示 **6** 张（`MAX_SCREENSHOTS = 6`），拒绝 `.svg`；按 contributing，绝对 URL 也必须是 GitHub 托管的 https 图。排序按数组顺序，把最强的放最前。
- curated 的 `screenshots.json` 优先于 README 图片抽取；没有声明时市场会从 README 自动抽图。
- **注意 .gitignore**：`examples/**/work/`、`examples/**/renders/`、`examples/**/deliverables/` 都被忽略（当前 `.gitignore`）；截图要放到会被 git 跟踪的位置（例如 `assets/screenshots/`），否则 CI/市场拿不到。
- **现状（2026-12-18 已发布）**：`screenshots.json` 已创建并 push，目前 3 张（< 6 上限），均提交在 `assets/screenshots/`。

当前文件内容：

```json
[
  "assets/screenshots/01-reference-overview.jpg",
  "assets/screenshots/02-compare-sheet.jpg",
  "assets/screenshots/03-renders.jpg"
]
```

### 5.4 npm 与 tarball（都可选）

**npm**：能让市场显示下载量、安装走预构建；不影响是否收录。**状态：截至 2026-12-18 12:49 +08:00 未发布（`registry.npmjs.org/dsh-blender-anything` 404），可选、不阻塞投稿。**

- 发布包的 `repository` 必须指回被收录的仓库（`git+https://github.com/wangxule/dsh-blender-anything.git`），映射从 registry 自动发现；**entry 里没有、也不能写 `npm:` 字段**（会被 entries 校验拒绝）。
- 现在 `package.json` 的 `repository` 已写对；`publishConfig.access: public` 已有。发布后核对 `registry.npmjs.org/dsh-blender-anything` 的 `dist-tags.latest` 等于发布版本，且 `dist.tarball` 真的能下载——新包名在 `npm publish` 返回后不一定立刻可装（常见 `0.0.0-stage` 占位或 tarball 短暂 404）。
- 已知坑：`dsh plugin add` 会静默跳过发布未满 24 小时的最新版（pnpm 行为）；要马上试就写 `dsh-blender-anything@0.1.0`。国内镜像可能滞后（`registry.npmmirror.com` 的 latest 可能是占位），以干净 profile 实际安装为准确认，必要时触发镜像 sync。
- 若依赖要跑构建脚本：`allowBuilds` 会影响整个 profile。本包是纯 ESM、无 install/postinstall 脚本，理论上不需要 build 授权；仍建议在全新 profile 实测。

**tarball**（可选，给「无法从 GitHub 源码安装」或作为更好的安装体验）：把 `.tgz` 挂到 GitHub Release，entry 加 `tarball:`。**状态：已发 Release v0.1.0，草稿已写 `tarball:`。**

```yaml
tarball: https://github.com/wangxule/dsh-blender-anything/releases/download/v0.1.0/dsh-blender-anything-0.1.0.tgz
```

- 必须是 GitHub Release 资产、https、`.tgz`/`.tar.gz`；不支持别家图床/文件托管。
- 用 `latest/download/` 时**文件名不能带版本号**；要带版本号就必须钉住 tag，所以这里用 pinned tag 的 URL（`.../releases/download/v0.1.0/dsh-blender-anything-0.1.0.tgz`，`docs/usage.md` 同一路径）。
- 已发布事实：GitHub Release **v0.1.0**（`v0.1.0 — Blender Anything`，published 2026-12-18 04:44:34 UTC）；资产 `dsh-blender-anything-0.1.0.tgz`，**9,282,626 bytes**，sha256 `d746ca824fd464488b21bb9d7a4a798313e8085228a277b14afae54e3c07dea7`。本地也有一份同名 9,282,626 字节的 tarball。
- 这行 `tarball:` 已随 `main` 推送（commit `52a385d` 写入；`market/awesome-dsh-plugin-entry.yml` 在 `main` 上为 1,223 字节）。

### 5.5 其它仓库卫生

- `dsh-plugin` topic（必需）已加；topics 共 7 个：`dsh-plugin`、`blender`、`deepseek-harness`、`ai-agent`、`3d-modeling`、`image-to-3d`、`video-to-3d`。License 可见（本仓库 MIT）。
- README.md 是评审第一入口：写清安装命令、依赖要求（Blender 5.2 / Python 3.10+ / Pillow / NumPy / OpenCV for video）、四个工具、`blender-anything` skill、限制（不做相机求解、非摄影测量、无 GUI 桥接）。**README.md / README.zh.md 已存在并已 push**（13,529 / 12,668 字节）。
- `package.json` 的 `files` 列了 `README.md`、`README.zh.md`、`CHANGELOG.md`、`SECURITY.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`screenshots.json` 等；这些现在都已存在。
- 验证记录：`docs/verification.md`（`0.1.0`）：`npm test` 18 个 Node + 32 个 Python 测试 PASS；`npm run validate` 127 passed / 0 failed；`npm run test:e2e` PASS；已安装 DSH 会话内四工具、skill 与 `doctor` 实测 PASS。
- `engines.dsh` 现在是 `>=0.3.0-rc.3 <0.4.0-0`，能匹配本机 DSH 0.3.0-rc.3（`engines.dsh` 存在时它单独决定兼容性）。官方 `@deepseek-ai/*` 用 `peerDependencies`，符合 contributing 的推荐；peer range 必须带可匹配 running 的 prerelease 分支（contributing 的警告），不要随便改成 `>=0.0.1-rc.1 <0.2.0` 这种宽范围。
- 不要提交 `node_modules/`、`.test-tmp/`、`examples/**/work/` 等；`.gitignore` 已覆盖，但注意 `examples/**/truth/` 不被忽略（示例真值可以保留）。

## 6. 当前状态（2026-12-18 12:49 +08:00 更新：已发布，只等满 1 天）

上一版（12:23 快照）列出的缺口已全部关闭。以下状态以 GitHub API、`git ls-remote` 与本地文件复核为准：

| 项 | 状态 | 证据 / 备注 |
|---|---|---|
| `dsh.bundle` + `cordis.patch.yml` | ✅ | 根 `package.json` 的 `dsh.bundle.patch` → `./cordis.patch.yml`，随 `main` 发布 |
| `engines.dsh` / peerDependencies | ✅ | `>=0.3.0-rc.3 <0.4.0-0` 可匹配 DSH 0.3.0-rc.3 |
| `repository` / `homepage` / `bugs` | ✅ | 指向 `wangxule/dsh-blender-anything` |
| `locale/en.json`、`locale/zh.json`、`meta.detail`、`docs/DETAIL*.md`、`docs/preview.svg` | ✅ | 已 push；中英文详情 |
| DSH icon `assets/icon.svg`；商店位图 `assets/icon-180.png` | ✅ | 180×180 PNG，16,617 字节；raw URL 实测 HTTP 200 |
| `README.md` / `README.zh.md` | ✅ | 13,529 / 12,668 字节，已 push；`docs/verification.md` 验证记录也在 |
| `screenshots.json` + 截图 | ✅ | 3 张：`assets/screenshots/01-reference-overview.jpg`、`02-compare-sheet.jpg`、`03-renders.jpg`（已 push） |
| GitHub 仓库 / remote | ✅ | public；`created_at` = **2026-12-18 04:34:27 UTC**；default `main`；`origin` 已设；HEAD `4f5a2bb` |
| `dsh-plugin` topic 等 | ✅ | 7 个 topic：`dsh-plugin`、`blender`、`deepseek-harness`、`ai-agent`、`3d-modeling`、`image-to-3d`、`video-to-3d` |
| 提交 | ✅ | `main` 已推：`d3a746e` → `fea3fc8` → `2b1555e` → `52a385d` → `aeace09` → `147dfdb` → `0858998`（功能、Windows CI 修复、tarball、发布记录、PR 链接；工作树干净） |
| GitHub Release / tarball | ✅ | Release **v0.1.0**（2026-12-18 04:44:34 UTC），asset `dsh-blender-anything-0.1.0.tgz`，9,282,626 bytes，sha256 `d746ca82…c07dea7`；草稿已含 pinned-tag tarball URL |
| 仓库年龄 | ⏳ | `created_at` + 24h = **2026-12-19 04:34:27 UTC（12:34:27 +08:00）**；PR #24208 在到期前已提交，Submission gate 的年龄检查等待自动重跑（不推空提交、不重开 PR） |
| npm 发布 | — | 可选，未做（2026-12-18 12:49 +08:00 registry 404）；不影响本次收录 |
| awesome-dsh-plugin PR | ✅ | [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208)：单文件 `data/plugins/wangxule__dsh-blender-anything.yml`（fork commit `cbd7fde`），`changed_files=1`，`mergeable=true`；Submission gate 排队中 |

> 规则调研相关的内容（§1–§5）仍是 2026-12-18 的规则快照；发布事实与状态以本节及 §7 为准。

## 7. 发布记录（2026-12-18）

以下均为已发生、可复核的事实（UTC 时间；2026-12-18 12:49 +08:00 用 GitHub API / `git ls-remote` 复核）：

| 时间（UTC） | 事件 | 证据 |
|---|---|---|
| 2026-12-18 04:34:27 | 创建 public 仓库 `wangxule/dsh-blender-anything`；`archived=false`，`default_branch=main` | GitHub API `repos/wangxule/dsh-blender-anything` 的 `created_at` |
| — | `main` 已推送，HEAD **`52a385d`**（`fix: make media test path comparison portable on Windows CI`，2026-12-18 12:47:53 +08:00；同时把 `tarball:` 写入 `market/awesome-dsh-plugin-entry.yml`）。此前：`2b1555e` 清 Python 缓存、`fea3fc8` feat、`d3a746e` bootstrap | `git ls-remote origin refs/heads/main`；GitHub API commits |
| — | topics 已设 7 个：`dsh-plugin`、`blender`、`deepseek-harness`、`ai-agent`、`3d-modeling`、`image-to-3d`、`video-to-3d` | GitHub API `topics` |
| — | README.md / README.zh.md、locale、docs（DETAIL、preview、verification）、`screenshots.json` 与 3 张截图、icon 随 `main` 发布（`main` 树共 93 个文件） | `git ls-tree -r --name-only origin/main` |
| 2026-12-18 04:44:34 | Release **v0.1.0**（`v0.1.0 — Blender Anything`）发布 | GitHub API `releases/tags/v0.1.0` |
| — | 资产 `dsh-blender-anything-0.1.0.tgz`：**9,282,626 bytes**，sha256 `d746ca824fd464488b21bb9d7a4a798313e8085228a277b14afae54e3c07dea7`；本地同名文件大小一致 | GitHub API asset `size` / `digest`；`Get-Item` |
| — | `https://raw.githubusercontent.com/wangxule/dsh-blender-anything/main/assets/icon-180.png` 返回 HTTP 200（16,617 B） | HEAD 请求 |
| — | `main` 上的 `market/awesome-dsh-plugin-entry.yml` 已含 `tarball:` 与 `icon`（`52a385d` 写入）；工作树在 PR 提交时干净 | `git show --stat 52a385d`；`git status --short` |
| 2026-12-18 04:52 UTC | 提交 awesome-dsh-plugin PR **#24208**：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208 （fork `wangxule/awesome-dsh-plugin`，分支 `add-dsh-blender-anything`，单文件 commit `cbd7fde`）；首次 check 排队中 | GitHub API `pulls/24208` |

**年龄条件与 PR**：PR #24208 已于 2026-12-18 04:52 UTC 提前提交；仓库满 24 小时 = **2026-12-19 04:34:27 UTC / 12:34:27 +08:00**。早于这个时间，Submission gate 会写「repository is X days old (needs 1)」；按 contributing 说明，gate 的陈旧结论会自动重跑，不需要推空提交或重开 PR。从 PR 到合并还需人工评审，没有固定时限。

**已执行的 PR 步骤与剩余结果**：

1. ✅ Fork `awesome-dsh-plugin/awesome-dsh-plugin`；在 fork 的 `add-dsh-blender-anything` 分支上只新增 `data/plugins/wangxule__dsh-blender-anything.yml`（内容＝ `market/awesome-dsh-plugin-entry.yml`，含 `tarball`、`icon`）。
2. ✅ 创建 PR [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208)：只改 1 个文件（+8 行），正文含差异说明、验证摘要与年龄说明；未改 README 或任何既有条目。
3. ⏳ 等 **PR check** 与 **Submission gate**；若 `held: author`，推同一分支并留一条评论。
4. ⏳ 合并后：站点与 README 自动重建 → `awesome-dsh-plugin.com/plugins.json` 出现该条 → dsh-market 下次打开即可见。
5. 可选：npm 发布。

## 8. 剩余发布动作（含已完成记录）

### 提交前逐项打勾（2026-12-18 12:49 +08:00）

- [x] 已提交并推送到 public 的 `wangxule/dsh-blender-anything`（`main` HEAD `4f5a2bb`；`origin` 已设）。`market/awesome-dsh-plugin-entry.yml` 的 tarball 行已随 `52a385d` 推送。

- [ ] 仓库 `created_at` 已满 24 小时（**待 2026-12-19 04:34:27 UTC / 12:34:27 +08:00**；PR #24208 已提前提交并如实注明，等 gate 自动重跑）；`dsh-plugin` topic 已加 ✅。
- [x] README.md / README.zh.md 存在，写清安装、依赖、四个工具、`blender-anything` skill 与限制。
- [x] `dsh.bundle.patch` 指向的 `cordis.patch.yml` 在 `files` 里；`locale`、`docs`、`assets` 也在。
- [x] `locale/en.json`、`locale/zh.json` 的 `meta` 与 `meta.detail` 正确；`docs/DETAIL*.md` 与 `docs/preview.svg` 存在。
- [x] `assets/icon.svg`（DSH 图标）与 `assets/icon-180.png`（商店位图）在 `main` 上，raw URL 返回 200。
- [x] `screenshots.json` 已创建且 3 张截图已提交（< 6 张；来自 `assets/screenshots/`）。
- [x] 草稿的 `url`、`name`、`icon`、`tarball` 与真实仓库一致；提 PR 时文件名是 `data/plugins/wangxule__dsh-blender-anything.yml`。
- [x] 安装实测通过（`docs/verification.md`）：`plugin_manager` 安装、`doctor`、四工具、skill、e2e 与 live DSH 会话均 PASS。
- [x] PR diff 只有 `data/plugins/wangxule__dsh-blender-anything.yml` 一个新增文件（`changed_files=1`），没有碰 README 或别人的条目。
- [x] PR 模板已勾选可确认项，并附差异说明与实测记录；其中「仓库满 1 天」一项如实留空并注明等待 gate 自动重跑。

### 第 1–3 步：已完成（发布与实测）

1. **补齐并提交本地内容**：`d3a746e` → `fea3fc8` → `2b1555e` → `52a385d`；`main` 已推（README、locale、screenshots、验证记录等 93 个文件）。`npm run validate`、`npm test`、`npm run test:e2e` 与已安装 DSH 会话的实测记录见 `docs/verification.md`。
2. **建 GitHub public 仓库并推送**：2026-12-18 04:34:27 UTC 创建；topics 已设；默认分支 `main`；`origin` = `https://github.com/wangxule/dsh-blender-anything.git`。
3. **Release v0.1.0**：2026-12-18 04:44:34 UTC 发布；asset `dsh-blender-anything-0.1.0.tgz`（9,282,626 B，sha256 `d746…dea7`）；草稿的 `tarball:` 指向它。

### 第 4 步：PR 已提交，等仓库满 1 天后 gate 重跑（⏳ 外部等待项）

`created_at` + 24h = **2026-12-19 04:34:27 UTC（12:34:27 +08:00）**。PR #24208 已提前提交；到点之前 Submission gate 会写「repository is X days old (needs 1) — ... re-runs by itself」，等它自动重跑即可（不要推空提交、不要重开 PR）。

### 第 5 步：向 awesome-dsh-plugin 提一个文件的 PR（✅ 已创建 #24208）

以下命令保留作为复现/补维护参考（本次已经执行并创建 PR #24208）：

```sh
gh repo fork awesome-dsh-plugin/awesome-dsh-plugin --clone
cd awesome-dsh-plugin
git switch -c add-wangxule-dsh-blender-anything
# 复制本地草稿（含 tarball、icon），不改一个字：
#   ../dsh-blender-anything/market/awesome-dsh-plugin-entry.yml
#   -> data/plugins/wangxule__dsh-blender-anything.yml
git add data/plugins/wangxule__dsh-blender-anything.yml
git commit -m "Add wangxule/dsh-blender-anything"
git push -u origin add-wangxule-dsh-blender-anything
gh pr create --repo awesome-dsh-plugin/awesome-dsh-plugin \
  --title "Add wangxule/dsh-blender-anything" \
  --body-file .github/pull_request_template.md
```

- diff 只能有 `data/plugins/wangxule__dsh-blender-anything.yml` 一个新增文件（**不要**碰 README.md / README.zh.md / data 下别的文件）。
- PR 模板逐条勾选：one file、`dsh.bundle`、repo ≥1 day、category、描述无营销词、`dsh-plugin` topic。再补一段 §4.3 的差异说明、`docs/verification.md` 的实测摘要，以及 Release/tarball 链接。
- 已确认：`main` 的 `market/awesome-dsh-plugin-entry.yml` 已含 `tarball` 与 `icon`；PR 里复制的内容与该文件一致（1,223 字节，commit `cbd7fde`）。
- 可选本地预检（见 §2.1）：`npm ci && node scripts/generate-readme.mjs`；验证后丢弃 README 改动。

### 第 6 步：看 CI 与评审

- 关注 **PR check** 与 **Submission gate**（gate 查 dsh.bundle / 年龄 / archived / 非 DSH 本体等）；红叉会给具体原因，推到同一分支修复即可，不需要新 PR。
- 若被 `held: author`：按评论修改 → 推同一分支 → 留一条评论说明；等人工重审。
- 不要修改别人的条目；要改自己的描述就只改自己的 yml。

### 第 7 步：合并之后

- README 与站点在 `main` 上自动重生成；dsh-market 打开时实时拉 `https://awesome-dsh-plugin.com/plugins.json`，无需再投稿（README 原话：usually within a day）。
- 核对：`plugins.json` 里出现 `wangxule/dsh-blender-anything` → 重新打开 dsh-market 搜索 → 能看到卡片、icon、`screenshots`、中英描述 → 一键安装。
- 后续维护：仓库保持活跃；截图/README 改自己仓库即可（无需 PR）；description 更新仍走一条只改自己 yml 的 PR；周期扫描会标记消失/归档/停更的条目，所以别让仓库荒掉。

## 9. 来源

- [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) — [contributing.md](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)；[scripts/lib/entries.mjs](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/scripts/lib/entries.mjs)（entry schema、slug、category、icon/tarball 校验）；[scripts/check-submission.mjs](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/scripts/check-submission.mjs)（`MIN_AGE_DAYS = 1`、`MAX_ENTRIES_PER_PR = 3`、dsh.bundle / archived）；[pr-check.yml](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/.github/workflows/pr-check.yml)；[pull_request_template.md](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/.github/pull_request_template.md)。
- [awesome-dsh-plugin.com/plugins.json](https://awesome-dsh-plugin.com/plugins.json) 与 [data/plugins](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/tree/main/data/plugins)（2026-12-18 快照：README 5,925,388 字节、16,186 条；`/blender/i` 17 条；该目录共 16,186 个 yml）。
- 已读的具体条目：`data/plugins/` 下 `CheshireJCat__blender.yml`、`sixtysevenlf__dsh-blender-plugin.yml`、`STARDUSTLC666__dsh-blender-studio.yml`、`JOJO-Adam__dsh-blender.yml`、`pearjelly__deep-blend--packages-deepblend-bundle.yml`、`RoderickWilliams__dsh-local-3d-studio.yml`、`TianyiMa96__dsh-polymcrystal-blender.yml`、`TreeCodeTyper__dsh-blender-mc.yml`、`XuezuoYS__dsh-blender-mcp-bridge.yml`、`adithyanraj03__dsh-blender-preview.yml`、`iimaguest__dsh-blender-annotate.yml`、`439436269-ctrl__dsh-preview-blender.yml`、`439436269-ctrl__dsh-blend-preview.yml` 等。
- [dsh-market/dsh-market](https://github.com/dsh-market/dsh-market) README（`Submit your plugin`、`Where the catalog comes from`；本机安装版本 1.88.2）；[dshmarket](https://www.npmjs.com/package/dshmarket)。
- dsh-market 客户端 1.88.2 的截图限制（`MAX_SCREENSHOTS = 6`、GitHub 图床白名单、拒 `.svg`）来自本机 `D:/tool/dsh-home/profiles/desktop/node_modules/dshmarket/client/client.js`。
- 本机 DSH 0.3.0-rc.3 自带 `dsh-doc` skill：`references/host-plugin.md`（locale/meta/icon/`meta.detail` 与 `files` 要求）、`references/plugin-details.md`（detail 文档规格与上限）、`references/dsh-version.md`（`engines.dsh`）；运行版本取自 `D:/tool/dsh-home/dsh-runtimes/dsh-primary-runtime/runtime.json` 的 `desktopVersion`。
- 本项目内的 [`docs/usage.md`](usage.md)（安装命令、依赖、限制）、[`docs/verification.md`](verification.md)（0.1.0 实测记录）与 [`docs/prior-art.md`](prior-art.md)（差异定位）；[`market/awesome-dsh-plugin-entry.yml`](../market/awesome-dsh-plugin-entry.yml)（投稿草稿）。
- 发布后复核（2026-12-18 12:49 +08:00）：[仓库 API](https://api.github.com/repos/wangxule/dsh-blender-anything)、[main commit 52a385d](https://github.com/wangxule/dsh-blender-anything/commit/52a385d466c3a26759093da19d2df42e6953ce6f)、[Release v0.1.0](https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.1.0)、[screenshots.json](../screenshots.json)、[README.md](../README.md)、[docs/verification.md](verification.md)。
---

## 0.2.0 更新（2026-12-18，下午）

- `main` 已推 **v0.2.0**（commit `a77b105`），Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.2.0>；tarball `dsh-blender-anything-0.2.0.tgz`，9,319,396 B，SHA-256 `b640da3e7bf6e2cec299984f2e03fa1728ed93119380287fe3a7cde9fde8ddae`。
- awesome-dsh-plugin PR [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208) 的 fork 分支 `add-dsh-blender-anything` 已更新到 commit `a074276`（只把 `tarball` 从 v0.1.0 改到 v0.2.0）；并留了说明评论。PR 仍 mergeable；仓库年龄 gate 仍需等到 2026-12-19 04:34:27 UTC 后自动重跑，**尚未合并 / 未上架 dsh-market**。
- 0.2.0 新能力：EEVEE 纹理预览、按次 `max_video_frames`、−0.0 lossless JSON 修复；测试 Node 22 / Python 35 / validate 128 / E2E 88.7s；实战案例见 `docs/case-study-shuyou-taishan.md`。

---

## 0.2.1 更新（2026-12-18）

- `main` 已推 **v0.2.1**（commit `b3ee6dd`，含案例研究数据更正的 `28f2e04`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.2.1>；tarball `dsh-blender-anything-0.2.1.tgz`，**9,365,819 B**，SHA-256 `1032322bdb43ac73ad580662ba8329c876df1b5d83d9d46a835d9d15bc1c7d7e`。
- awesome-dsh-plugin PR [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208) 的 fork 分支已更新到 `5784b880c16c9aaf3cd337f1831b9111b7312b21`（entry 的 tarball 与 description 更新到 v0.2.1）；PR 正文已改用当前测试数据，并新增说明评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/issues/24208#issuecomment-7832589565>。PR 仍为 open / mergeable；仓库年龄 gate 仍需等 2026-12-19 04:34:27 UTC 后重跑，**尚未合并 / 未上架 dsh-market**。
- 0.2.1 新能力：`videoBackend`（`auto` 默认 / `ffmpeg` / `opencv`）、`ffmpegPath` / `ffprobePath` 与 `FFMPEG_PATH` / `FFPROBE_PATH`、ffprobe 元数据（时长 / fps / 帧数 / 旋转）、每条视频源记录实际 `videoBackend`、`doctor` 报告 ffmpeg/ffprobe 与生效后端；`auto` 在缺少 ffmpeg 时回退 OpenCV。
- 验证：Node 25 / Python 44 / validate 128 / E2E PASS（doctor 报告 `videoBackend: ffmpeg`）；GitHub Actions run [50241593961](https://github.com/wangxule/dsh-blender-anything/actions/runs/50241593961) 在 Ubuntu（ffmpeg 8.0.1）和 Windows（ffmpeg 9.1）均通过，日志确认 ffmpeg 后端用例执行；详见 `docs/verification.md`。

---

## 0.3.0 更新（2026-12-18）

- `main` 已推 **v0.3.0**（commit `71ee587`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.0>；tarball `dsh-blender-anything-0.3.0.tgz`，**9,389,335 B**，SHA-256 `39a67255de1e6ca9d64f9a9e9c23a6a39395cd823189d34f6e42860a0fa13826`。
- awesome-dsh-plugin PR [#24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208) 的 fork 分支已更新到 `b540f8dc9fe8312e78ac1178b1bb69bdcdd27dad`（entry tarball 指向 v0.3.0）；PR 正文已更新到当前验证数字，并新增说明评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7833278271>。PR 仍为 open / mergeable；仓库年龄 gate 仍需等 2026-12-19 04:34:27 UTC 后重跑，**尚未合并 / 未上架 dsh-market**。
- 0.3.0 新能力：`videoSampleFps` / `video_sample_fps` 采样控制；ramp 时序回归；stream duration 优先与尾帧容错；运行期 ffmpeg → OpenCV 回退；creation_time / color / rotation 元数据与 HDR warning；`project.json.timeline`；build.py 快照 + SHA-256 与 stale-script warning。
- 调研与后续计划：[development-plan.md](development-plan.md) — 对照 blender-anything 的 FFmpeg 做法、评估 dsh-blender-studio 的工作流录制 / 配方 / 回放，并给出写实建模（轮廓对比 / Mesh QA / lookdev / 迭代协议 / 可选相机）的优先级；NOTICE 已补充 dsh-blender-studio（MIT）的设计归属。
- 验证：Node 29 / Python 51 / validate 128 / E2E PASS（timeline = ingest→plan→build→compare→export，build.py 快照一致，stale warning 生效）；GitHub Actions run [50246212668](https://github.com/wangxule/dsh-blender-anything/actions/runs/50246212668) 在 Ubuntu 与 Windows 均通过。

---

## 0.3.1 更新（2026-12-18）

- `main` 已推 **v0.3.1**（commit `1bf6fec`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.1>；tarball `dsh-blender-anything-0.3.1.tgz`，**9,423,901 B**，SHA-256 `f29e64b6a841131aece97f27785855adc42779e0d99bdab15f13ef04c5068381`。
- PR fork 分支已更新到 `74802f326c8de0453b19d5293c98b0e683bb47df`（entry tarball → v0.3.1）；PR 正文更新为 29 Node / 54 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7833563193>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.3.1 新能力：`compare` pairs 的 bbox 归一化轮廓诊断（IoU、boundaryMeanPx、areaRatio、aspectDelta）、灰/绿/粉 overlay、border-background mask 与 border-seeded GrabCut 回退（`grabcut-border-seeded`）、结果字段 `silhouetteOverlays` / `silhouetteAvailablePairs` / `silhouetteNote`；不可靠时明确 `available:false`。模型输出仍是“形状诊断，不是准确率/同机位”，无阈值判定。
- 验证：Node 29 / Python 54 / validate 128 / E2E PASS（compare 报告 3 个 pair 的 silhouette 可用、overlay 存在；timeline、快照、EEVEE 断言通过）；GitHub Actions run [50248134627](https://github.com/wangxule/dsh-blender-anything/actions/runs/50248134627) 在 Ubuntu 与 Windows 均通过。

---

## 0.3.2 更新（2026-12-18）

- `main` 已推 **v0.3.2**（commit `661724d`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.2>；tarball `dsh-blender-anything-0.3.2.tgz`，**9,439,279 B**，SHA-256 `be9b536fd35ae7511662e0bf222bd7c7e57cc01f1915a7dae71dd923eaaead4f`。
- PR fork 分支已更新到 `06ed52d02ca02f863d0fb2b57463588250b1a688`（entry tarball → v0.3.2）；PR 正文更新为 33 Node / 55 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7833818822>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.3.2 新能力：每次 build/inspect 的只读 bmesh Mesh QA（`stats.meshAudit` — non-manifold、退化面、孤立点、非有限坐标、负缩放、空材质槽、闭合网格负体积；boundary edge 只记录不判失败）；Mesh QA warnings 进入 build/export；`status` 的 `meshAudit` checklist；`state.planReconciliation` 弱 plan↔bounds 对账；desk-lamp 示例的重复 lathe 环导致的 128 个零面积四边形已修复（三角形 62,188 → 61,676）。
- 验证：Node 33 / Python 55（15 real-Blender）/ validate 128 / E2E PASS（Mesh QA clean；12 个 mesh、416 条 boundary edge、3 个 open surface；planReconciliation partial）；GitHub Actions run [50250060821](https://github.com/wangxule/dsh-blender-anything/actions/runs/50250060821) 在 Ubuntu 与 Windows 均通过。

---

## 0.3.3 更新（2026-12-18）

- `main` 已推 **v0.3.3**（commit `d1dca6e`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.3.3>；tarball `dsh-blender-anything-0.3.3.tgz`，**9,454,492 B**，SHA-256 `f56cad4c2ae59c4666917eb7d7566fb0227a9d80dafb5a468c0c4fc21ab90645`。
- PR fork 分支已更新到 `26908afb31ffabe7e7f5747179093852fbcc3cfc`（entry tarball → v0.3.3）；PR 正文更新为 36 Node / 56 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7834120353>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.3.3 新能力：可选 `lookdev` 影棚（3 盏按 half-diagonal 缩放的 AREA 灯、逐视图摆位、中性 world、接地平面、EEVEE + AgX；临时隐藏场景灯/换 world 后清理，`scene.blend` 不变；`renderLookdev` 配置）；导出后 GLB 回读 `glbReadback`（glTF 版本、scene/node/mesh/primitive/三角形/材质/bin 字节；进入 result / manifest / report / project.deliverables；失败或计数过低为 warning）。
- 验证：Node 36 / Python 56（16 real-Blender）/ validate 128 / E2E PASS（glbReadback：1 scene、14 nodes、13 meshes、74,760 indexed triangles、6 materials；lookdev EEVEE override、3 灯 + backdrop、scene hash 不变）；GitHub Actions run [50251658272](https://github.com/wangxule/dsh-blender-anything/actions/runs/50251658272) 在 Ubuntu 与 Windows 均通过。

---

## 0.4.0 更新（2026-12-18）

- `main` 已推 **v0.4.0**（commit `5977bd0`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.4.0>；tarball `dsh-blender-anything-0.4.0.tgz`，**9,471,459 B**，SHA-256 `32faf017e65b41be3f485ed4134d3784f68646659c0b4cf11a3f2c8418c1d5c2`。
- PR fork 分支已更新到 `2be6612ca135eb01307d0d00e64d32b08511a45d`（entry tarball → v0.4.0）；PR 正文更新为 50 Node / 56 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7834670768>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.4.0 新能力：`review-preset.json` + `review action=preset`（dry_run 零写入、PRESET_NOT_READY 前置检查、stopOnError）；`status.acceptance` 6 项确定性流程检查；`review action=ledger` → `reviews/iterations.json`（P0–P3、必须带 evidence、按 iteration 替换、停止建议）；`.build.lock`（O_EXCL、stale reclaim、BUILD_BUSY）。
- 验证：Node 50 / Python 56 / validate 128 / E2E PASS（preset dry-run/run、ledger、acceptance 生命周期、BUILD_BUSY、此前 Mesh QA/silhouette/lookdev/GLB 断言）；GitHub Actions run [50254966062](https://github.com/wangxule/dsh-blender-anything/actions/runs/50254966062) 在 Ubuntu 与 Windows 均通过。

---

## 0.5.0 更新（2026-12-18）

- `main` 已推 **v0.5.0**（commit `c3155c6`）；Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.5.0>；tarball `dsh-blender-anything-0.5.0.tgz`，**9,482,405 B**，SHA-256 `ce0403c5270046d2105e755f2653102e4d04ea70d3354d4c4cac3750cf180279`。
- PR fork 分支已更新到 `644b36570c9212340029508b10765856176afa0b`（entry tarball → v0.5.0）；PR 正文更新为 54 Node / 58 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7834920798>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.5.0 新能力：可复制 `review-recipe.json` + `review action=recipe`（可选 build、compare、render_views、export；dry_run/stopOnError/前置检查；不写全局目录）；可选 `plan.camera` + `refcam` 透视视角（source/confidence 必填，示例相机 estimated 55 mm，不是标定解）；`refcam` 已加入 VIEWS 与工具描述。
- 验证：Node 54 / Python 58（18 real-Blender）/ validate 128 / E2E PASS（refcam 55mm PERSP；recipe dry-run 零写入 + build→compare→export 到 iteration 2；此前 0.4.x/0.3.x 断言通过）；GitHub Actions run [50256571711](https://github.com/wangxule/dsh-blender-anything/actions/runs/50256571711) 在 Ubuntu 与 Windows 均通过。

---

## 0.6.0 更新（2026-12-18）

- `main` 统一提交 **63599d3**（剩余路线图深度补全，v0.6.0），随后为 CI 稳定性补两个测试提交 `65c8511`、`91319f4`（VFR 帧率/中点 target 的平台可移植断言）。Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.6.0>；tarball `dsh-blender-anything-0.6.0.tgz`，**9,655,316 B**，SHA-256 `50bd23c0e40af21c07ae2fe7ea489a0355860f4ef23c4bcf9f0ed663bb61e11b`。
- PR fork 分支已更新到 `bdc5f2ab31dd73318e705f3de70127cfe41cf562`（entry tarball → v0.6.0）；PR 正文更新为 79 Node / 105 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7835826005>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.6.0 深度补全：单遍 ffmpeg + PTS/VFR + 18 格分页 + 首尾帧 + 测量网格；PBR 表、调色板取样、clay/wire QA、qualityAudit、可选本地 HDRI；显式 silhouette mask；blind critic packet/record；relative-only 可选 grader（SSIM + LPIPS/CLIP soft-skip）；`plan.reconstruction` 出处与可选 glTF 验证脚本。
- 验证：Node 79 / Python 105（29 real-Blender）/ validate 128 / E2E PASS（含 clay/wire、palette、critic、grader、qualityAudit 深度步骤）；GitHub Actions run [50262846197](https://github.com/wangxule/dsh-blender-anything/actions/runs/50262846197) 在 Ubuntu 与 Windows 均通过。前两次 Ubuntu run（50261980997、50262473224）因 ffmpeg 版本差异暴露 VFR 测试的时间假设，已改为使用 reported frame-rate band 与 reported duration 派生 target；最终绿色。

---

## 0.7.0 更新（2026-12-18）

- `main` 已统一提交 **48635c6**（可选外部 Sculta 后端 W5，含 spike、实现、测试与文档；单一 feature commit）。Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.7.0>；tarball `dsh-blender-anything-0.7.0.tgz`，**9,681,391 B**，SHA-256 `7a02bbbbaf359e6d4a65075a96159c1e6f50549a195c406619d8a89b62c25251`。
- PR fork 分支已更新到 `a97c0cf67227ccecfba2846784792fa9133fb3de`（entry tarball → v0.7.0）；PR 正文更新为 89 Node / 105 Python 并新增评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7837563713>。PR 仍为 open / mergeable；年龄 gate 未过，**未合并 / 未上架 dsh-market**。
- 0.7.0：接受 Sculta 为可选、外部、非默认后端（GPL-3.0-or-later，用户自行安装；不 bundle/不依赖/不复制代码）；新增 `action=sculta`、`scultaPath`/`scultaTimeoutSeconds`、doctor optional `sculta` check、`sculta` timeline kind、`project.latestSculta`/`status.state.sculta`、严格失败无输出、真实 GLB 回读门、`skills/blender-anything/references/sculta-optional.md` 与文档；acceptance/deliverables 不变。
- 验证：Node 89 tests / 25 files（87 pass，2 个 live Sculta tests 无 SCULTA_PATH 时 skip；本地显式 SCULTA_PATH 时 2/2 pass）、Python 105、validate 128、E2E PASS；真实 Sculta 0.4.8-dev flange 160 triangles + strict exit-3 smoke。GitHub Actions run [50274963539](https://github.com/wangxule/dsh-blender-anything/actions/runs/50274963539) 在 Ubuntu 与 Windows 均通过。

---

## 0.7.1 评审修复更新（2026-12-18）

- main 提交 **ce1a258**（fix: resolve Sculta review findings (v0.7.1)）修复 0.7.0 评审发现并补回归测试。Release：<https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.7.1>；tarball dsh-blender-anything-0.7.1.tgz，**9,685,990 B**，SHA-256 edc07db27cd00174b185ecaadb1c8b08c7f9ac6ea20976706ac865a3dc1881f4。
- PR fork 分支更新：entry commit **435b587dfdcf8997ebc6a692f811da743bbe95a9**（→ v0.7.1），PR 正文更新，最新评论 <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208#issuecomment-7838072335>；PR 仍 open / mergeable，未合并 / 未上架。
- 修复：doctor Sculta probe 不再用不存在的 project_dir 当 cwd；abort 抛 signal.reason；Windows npm extensionless shim/.cmd PATH 发现给可操作诊断；失败结果补 durationMs；执行冻结快照并按快照哈希；publish 中途失败回滚；两个点开头文件名误拒；optional smoke 校验 PNG/SVG；文档校正与独立重写示例 fixture。
- 验证：Node **92 tests / 25 files**（90 pass，2 live skip；有 SCULTA_PATH 时 live 2/2）；Python 105；validate 128；E2E PASS；GitHub Actions run [50278698986](https://github.com/wangxule/dsh-blender-anything/actions/runs/50278698986) Ubuntu + Windows 通过。
