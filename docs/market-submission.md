# 市场收录与投稿清单：awesome-dsh-plugin → dsh-market / DSH 插件页

> 调研快照：2026-12-18（Asia/Shanghai）。规则依据 awesome-dsh-plugin 的 `main` 分支：`contributing.md`、`scripts/lib/entries.mjs`、`scripts/check-submission.mjs`、`.github/workflows/pr-check.yml`、`.github/pull_request_template.md`；展示层依据本机 dshmarket 1.88.2 与本机 DSH 0.3.0-rc.3 自带 `dsh-doc` 参考（`references/host-plugin.md`、`references/plugin-details.md`、`references/dsh-version.md`）。规则会更新，动手前请以链接原文为准。
>
> 范围：只说明怎样让 dsh-blender-anything 被收录、怎样在 dsh-market 与 DSH 插件页上正确展示；不修改任何外部仓库。

**一句话**：向 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提一个只新增 `data/plugins/wangxule__dsh-blender-anything.yml` 的 PR（内容＝本仓库 [`market/awesome-dsh-plugin-entry.yml`](../market/awesome-dsh-plugin-entry.yml)）。合并后 dsh-market 自动读取同一份目录，**不要**向 dsh-market 提插件条目。

## 0. 一页结论

| 项 | 结论 |
|---|---|
| 投稿入口 | awesome-dsh-plugin 的 PR（不是 dsh-market，也不是 issue） |
| 新增文件 | `data/plugins/wangxule__dsh-blender-anything.yml` |
| 分类建议 | `tools`；备选 `skill`、`workflow`（理由见 §4） |
| 必须满足 | `dsh.bundle`；仓库创建满 1 天；`dsh-plugin` topic；描述与代码一致；只动自己这一条 |
| 当前最硬阻塞 | GitHub 仓库尚未创建（2026-12-18 查 `wangxule/dsh-blender-anything` 为 404，`git remote` 为空）→ 先建仓；`created_at` 起 24 小时后才能过年龄门槛 |
| 建议但可选 | npm 发布、`icon:`（已有 180 px 位图）、`screenshots.json`、GitHub Release `tarball:` |
| 本地草稿 | `market/awesome-dsh-plugin-entry.yml`：`url` / `name` / `category` / `icon` / `description.en` / `description.zh`，无注释 |

推荐顺序：**补齐展示元数据 → 建 GitHub 仓库并推送 → 加 `dsh-plugin` topic → 等满 1 天 → 向 awesome-dsh-plugin 提一个文件的 PR → 过 CI 与人工评审 → 合并后 dsh-market 自动可见**。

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
| 14 | `tarball`（可选） | 必须 https、GitHub Release 资产、`.tgz` / `.tar.gz` | 暂不填（尚无 Release；见 §5.4） |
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

草稿里的 icon URL：`https://raw.githubusercontent.com/wangxule/dsh-blender-anything/main/assets/icon-180.png`（本地文件 180×180 PNG，16,617 字节，已在 `assets/`）。**它只有在仓库已 push 到 `main` 后才有效**；如果先提 PR 时该地址还不可访问，先删掉 `icon:` 再提，之后再补。

### 5.3 截图：`screenshots.json` 放自己仓库

- 位置：仓库根、与 `package.json` 同目录，新增 `screenshots.json`；支持数组 `[...]` 或带 `screenshots` 字段的对象。
- 1–8 张（contributing）；路径相对该文件，不能以 `/` 开头、不能含 `..`；也可写 GitHub 托管 https 绝对 URL。
- 不要往 awesome-dsh-plugin 的 `data/screenshots.json` 加 key（旧的兜底文件，不再收新条目）。
- dsh-market 当前客户端限制：最多显示 **6** 张（`MAX_SCREENSHOTS = 6`），拒绝 `.svg`；按 contributing，绝对 URL 也必须是 GitHub 托管的 https 图。排序按数组顺序，把最强的放最前。
- curated 的 `screenshots.json` 优先于 README 图片抽取；没有声明时市场会从 README 自动抽图。
- **注意 .gitignore**：`examples/**/work/`、`examples/**/renders/`、`examples/**/deliverables/` 都被忽略（当前 `.gitignore`）；截图要放到会被 git 跟踪的位置（例如 `assets/screenshots/`），否则 CI/市场拿不到。
- 当前 `screenshots.json` 还没创建，`package.json` 的 `files` 已经列了它。建议 3–6 张：参考素材→计划、对比图、渲染结果、导出报告/交付物。

示例（文件名按实际替换）：

```json
[
  "assets/screenshots/01-reference-and-plan.png",
  "assets/screenshots/02-build-renders.png",
  "assets/screenshots/03-compare-sheet.png",
  "assets/screenshots/04-export-report.png"
]
```

### 5.4 npm 与 tarball（都可选）

**npm**：能让市场显示下载量、安装走预构建；不影响是否收录。

- 发布包的 `repository` 必须指回被收录的仓库（`git+https://github.com/wangxule/dsh-blender-anything.git`），映射从 registry 自动发现；**entry 里没有、也不能写 `npm:` 字段**（会被 entries 校验拒绝）。
- 现在 `package.json` 的 `repository` 已写对；`publishConfig.access: public` 已有。发布后核对 `registry.npmjs.org/dsh-blender-anything` 的 `dist-tags.latest` 等于发布版本，且 `dist.tarball` 真的能下载——新包名在 `npm publish` 返回后不一定立刻可装（常见 `0.0.0-stage` 占位或 tarball 短暂 404）。
- 已知坑：`dsh plugin add` 会静默跳过发布未满 24 小时的最新版（pnpm 行为）；要马上试就写 `dsh-blender-anything@0.1.0`。国内镜像可能滞后（`registry.npmmirror.com` 的 latest 可能是占位），以干净 profile 实际安装为准确认，必要时触发镜像 sync。
- 若依赖要跑构建脚本：`allowBuilds` 会影响整个 profile。本包是纯 ESM、无 install/postinstall 脚本，理论上不需要 build 授权；仍建议在全新 profile 实测。

**tarball**（可选，给「无法从 GitHub 源码安装」或作为更好的安装体验）：把 `.tgz` 挂到 GitHub Release，entry 加 `tarball:`。

```yaml
tarball: https://github.com/wangxule/dsh-blender-anything/releases/latest/download/dsh-blender-anything.tgz
```

- 必须是 GitHub Release 资产、https、`.tgz`/`.tar.gz`；不支持别家图床/文件托管。
- 用 `latest/download/` 时**文件名不能带版本号**；要带版本号就必须钉住 tag，例如 `.../releases/download/v0.1.0/dsh-blender-anything-0.1.0.tgz`（`docs/usage.md` 已写这个路径）。
- 尚无 Release，所以草稿没写 `tarball:`；先发 GitHub Release 并把 .tgz 真正传上去，再往 entry 加这一行。

### 5.5 其它仓库卫生

- `dsh-plugin` topic（必需）；GitHub repo 的 About 里写一句和 `description` 一致的话；License 可见（本仓库 MIT）。
- README.md 是评审第一入口：写清安装命令、依赖要求（Blender 5.2 / Python 3.10+ / Pillow / NumPy / OpenCV for video）、四个工具、`blender-anything` skill、限制（不做相机求解、非摄影测量、无 GUI 桥接）。**当前 README.md 还没出现**（见 §6）。
- `package.json` 的 `files` 列了 `README.md`、`README.zh.md`、`CHANGELOG.md`、`SECURITY.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`screenshots.json` 等；发布前确保它们存在，或删掉列表里不存在的项。
- `engines.dsh` 现在是 `>=0.3.0-rc.3 <0.4.0-0`，能匹配本机 DSH 0.3.0-rc.3（`engines.dsh` 存在时它单独决定兼容性）。官方 `@deepseek-ai/*` 用 `peerDependencies`，符合 contributing 的推荐；peer range 必须带可匹配 running 的 prerelease 分支（contributing 的警告），不要随便改成 `>=0.0.1-rc.1 <0.2.0` 这种宽范围。
- 不要提交 `node_modules/`、`.test-tmp/`、`examples/**/work/` 等；`.gitignore` 已覆盖，但注意 `examples/**/truth/` 不被忽略（示例真值可以保留）。

## 6. 当前差距（本地快照：2026-12-18 12:23 +08:00）

| 项 | 状态 | 要做 |
|---|---|---|
| `dsh.bundle` + `cordis.patch.yml` | ✅ 已在根 `package.json` 与 `./cordis.patch.yml` | — |
| `engines.dsh` / peerDependencies | ✅ 可匹配 DSH 0.3.0-rc.3 | 发布前在真实 host 验一遍 |
| `repository` / `homepage` / `bugs` | ✅ 已加 | — |
| `locale/en.json`、`locale/zh.json`、`meta.detail` 与 `docs/DETAIL*.md`、`docs/preview.svg` | ✅ 已有 | 装后在中英文详情页核对 |
| DSH icon：`assets/icon.svg`；商店位图 `assets/icon-180.png` | ✅ 已有（180×180 PNG） | push 后确认 raw URL 可达 |
| README.md / README.zh.md | ❌ 还没出现（`docs/usage.md` 链接了 `../README.md`） | 发布前补；至少 README.md |
| `screenshots.json` | ❌ 还没创建 | 按 §5.3 建并放 3–6 张已跟踪的图 |
| GitHub 仓库 / remote | ❌ `git remote` 为空；API `wangxule/dsh-blender-anything` 404 | 建 public repo 并 push（建仓即开始 1 天计时） |
| `dsh-plugin` topic | ❌ 仓库未建 | 建仓后加 |
| 仓库年龄 | — 未开始 | `created_at` 满 24h 才过 gate |
| 提交 | ⚠️ 工作树只有 bootstrap 提交；`git status` 显示 16 项未提交（`package.json` 已改，其余多为 untracked） | push 前 `git add -A && git commit` |
| npm 发布 | — 未发布（registry 404） | 可选；发布后核对 dist-tag/tarball |
| GitHub Release / tarball | — 无 | 可选；`docs/usage.md` 已有 v0.1.0 tarball 安装命令 |

> 上表是写作时本地树的快照；写作过程中队友仍在补 README 等文件，若已补上以实际为准（`git status` / `ls`）。

## 7. 发布动作（按顺序执行）

### 提交前逐项打勾

- [ ] 工作树干净、测试通过，提交并推送到 public 的 `wangxule/dsh-blender-anything`（默认分支 `main`）。
- [ ] 仓库 `created_at` 已满 24 小时；`dsh-plugin` topic 已加。
- [ ] README.md 存在，写清安装、依赖、四个工具、`blender-anything` skill 与限制。
- [ ] `dsh.bundle.patch` 指向的 `cordis.patch.yml` 在 `files` 里；`locale`、`docs`、`assets` 也都在 `files` 里。
- [ ] `locale/en.json`、`locale/zh.json` 的 `meta` 与 `meta.detail` 正确；`docs/DETAIL*.md` 与 `docs/preview.svg` 存在。
- [ ] `assets/icon.svg`（DSH 图标）与 `assets/icon-180.png`（商店位图）在 push 后的 raw URL 上可访问。
- [ ] `screenshots.json` 已创建且图片已提交（1–8 张，推荐 ≤6 张；不能来自被 `.gitignore` 忽略的目录）。
- [ ] 草稿的 `url`、`name`、`icon` 与真实仓库一致；提 PR 时文件名是 `data/plugins/wangxule__dsh-blender-anything.yml`。
- [ ] 全新 profile 安装实测通过：`doctor`、四个工具、skill、插件详情中英文 meta 与 icon。
- [ ] PR diff 只有 `data/plugins/wangxule__dsh-blender-anything.yml` 一个新增文件，没有碰 README 或别人的条目。
- [ ] PR 模板逐项勾选，并附差异说明与实测记录。

### 第 1 步：补齐并提交本地内容

- 把 §6 的 README、`screenshots.json` 等补齐；跑一次 `npm run validate` 与测试（按仓库自身的证据）。
- `git add -A`，提交（当前实现还没提交；`git log` 只有 bootstrap 的 `d3a746e`）。

### 第 2 步：建 GitHub public 仓库并推送（开始 1 天计时）

```sh
gh repo create wangxule/dsh-blender-anything --public --source . --remote origin --push
gh repo edit wangxule/dsh-blender-anything --add-topic dsh-plugin
gh api repos/wangxule/dsh-blender-anything --jq '{created_at, archived, default_branch, topics}'
```

也可以用 GitHub UI 建仓后 `git remote add origin https://github.com/wangxule/dsh-blender-anything.git && git push -u origin main`。默认分支用 `main`（草稿里的 icon URL 是按 `main` 写的）。确认 `created_at`（年龄门槛按它算，不是按第一次 commit）。

### 第 3 步：装一遍（真实证据，不是声称）

按 `docs/usage.md` 在**全新 profile** 实测（GitHub source 或本地目录；可选再测 npm / Release tarball）：

```sh
dsh plugin --profile <fresh> add ./dsh-blender-anything
# 或（npm 发布后）
dsh plugin --profile <fresh> add dsh-blender-anything@0.1.0
```

在 DSH 里：调用 `blender_anything_run` `{action: "doctor"}`；确认四个 `blender_anything_*` 工具与 `blender-anything` skill 可见；打开插件详情看中英文 `meta` 与 icon；跑一个 desk-lamp 示例；确认 `screenshots.json` 里的图都能打开。记录结果，PR 正文可以引用。

### 第 4 步：等 repo 满 1 天

`created_at` 起 24 小时后，Submission gate 的年龄检查才会绿；不足时它会在 CI 里写明「repository is X days old (needs 1) — ... re-runs by itself」，不需要改任何东西。若提前开了 PR，等它自动重跑即可（不要推空提交、不要重开 PR）。

### 第 5 步：向 awesome-dsh-plugin 提一个文件的 PR

```sh
gh repo fork awesome-dsh-plugin/awesome-dsh-plugin --clone
cd awesome-dsh-plugin
git switch -c add-wangxule-dsh-blender-anything
# 复制草稿，不改一个字：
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
- PR 模板逐条勾选：one file、`dsh.bundle`、repo ≥1 day、category、描述无营销词、`dsh-plugin` topic。再补一段 §4.3 的差异说明与实测结果。
- 可选本地预检（见 §2.1）：`npm ci && node scripts/generate-readme.mjs`；验证后丢弃 README 改动。

### 第 6 步：看 CI 与评审

- 关注 **PR check** 与 **Submission gate**（gate 查 dsh.bundle / 年龄 / archived / 非 DSH 本体等）；红叉会给具体原因，推到同一分支修复即可，不需要新 PR。
- 若被 `held: author`：按评论修改 → 推同一分支 → 留一条评论说明；等人工重审。
- 不要修改别人的条目；要改自己的描述就只改自己的 yml。

### 第 7 步：合并之后

- README 与站点在 `main` 上自动重生成；dsh-market 打开时实时拉 `https://awesome-dsh-plugin.com/plugins.json`，无需再投稿（README 原话：usually within a day）。
- 核对：`plugins.json` 里出现 `wangxule/dsh-blender-anything` → 重新打开 dsh-market 搜索 → 能看到卡片、icon、`screenshots`、中英描述 → 一键安装。
- 后续维护：仓库保持活跃；截图/README 改自己仓库即可（无需 PR）；description 更新仍走一条只改自己 yml 的 PR；周期扫描会标记消失/归档/停更的条目，所以别让仓库荒掉。

## 8. 来源

- [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) — [contributing.md](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)；[scripts/lib/entries.mjs](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/scripts/lib/entries.mjs)（entry schema、slug、category、icon/tarball 校验）；[scripts/check-submission.mjs](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/scripts/check-submission.mjs)（`MIN_AGE_DAYS = 1`、`MAX_ENTRIES_PER_PR = 3`、dsh.bundle / archived）；[pr-check.yml](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/.github/workflows/pr-check.yml)；[pull_request_template.md](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/.github/pull_request_template.md)。
- [awesome-dsh-plugin.com/plugins.json](https://awesome-dsh-plugin.com/plugins.json) 与 [data/plugins](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/tree/main/data/plugins)（2026-12-18 快照：README 5,925,388 字节、16,186 条；`/blender/i` 17 条；该目录共 16,186 个 yml）。
- 已读的具体条目：`data/plugins/` 下 `CheshireJCat__blender.yml`、`sixtysevenlf__dsh-blender-plugin.yml`、`STARDUSTLC666__dsh-blender-studio.yml`、`JOJO-Adam__dsh-blender.yml`、`pearjelly__deep-blend--packages-deepblend-bundle.yml`、`RoderickWilliams__dsh-local-3d-studio.yml`、`TianyiMa96__dsh-polymcrystal-blender.yml`、`TreeCodeTyper__dsh-blender-mc.yml`、`XuezuoYS__dsh-blender-mcp-bridge.yml`、`adithyanraj03__dsh-blender-preview.yml`、`iimaguest__dsh-blender-annotate.yml`、`439436269-ctrl__dsh-preview-blender.yml`、`439436269-ctrl__dsh-blend-preview.yml` 等。
- [dsh-market/dsh-market](https://github.com/dsh-market/dsh-market) README（`Submit your plugin`、`Where the catalog comes from`；本机安装版本 1.88.2）；[dshmarket](https://www.npmjs.com/package/dshmarket)。
- dsh-market 客户端 1.88.2 的截图限制（`MAX_SCREENSHOTS = 6`、GitHub 图床白名单、拒 `.svg`）来自本机 `D:/tool/dsh-home/profiles/desktop/node_modules/dshmarket/client/client.js`。
- 本机 DSH 0.3.0-rc.3 自带 `dsh-doc` skill：`references/host-plugin.md`（locale/meta/icon/`meta.detail` 与 `files` 要求）、`references/plugin-details.md`（detail 文档规格与上限）、`references/dsh-version.md`（`engines.dsh`）；运行版本取自 `D:/tool/dsh-home/dsh-runtimes/dsh-primary-runtime/runtime.json` 的 `desktopVersion`。
- 本项目内的 [`docs/usage.md`](usage.md)（安装命令、依赖、限制）与 [`docs/prior-art.md`](prior-art.md)（差异定位）；[`market/awesome-dsh-plugin-entry.yml`](../market/awesome-dsh-plugin-entry.yml)（投稿草稿）。
