# 六个 3D 技能 · 插件侧评估与开发方案

日期：2026-12-18（Asia/Shanghai） · 评估证据来自外部 research workspace（不随仓库分发）

> 范围：只谈本插件（host-only DSH bundle）。网页侧的落位见 shuyou-taishan 的 `docs/SKILLS.md`。

## 0. 一页结论

| 候选 | 对插件的价值 | 决定 |
| --- | --- | --- |
| **sculta** | 硬表面参数化建模、严格布尔、快速四视图、STEP/3MF 导出，与现有“参考驱动 → Blender → 对比验收”互补 | **P1：可选外部后端**；GPL-3.0-or-later，不拷源码、不做默认依赖 |
| **cc-blender-skill** | 30 个链式 skill 的质检/参考锁定/多视图修复流程与 225 条触发集设计；但依赖运行中的 Blender MCP | **只借方法**；不安装 30 个 skill，不进运行时依赖 |
| **MifBlender** | 759 个类型化工具、lean 默认发现、逐调用回读、一次调用一个 undo | **只借架构**（上下文预算、回读契约）；server 许可是 source-available，非 OSI |
| **open-3d-skills** | 浏览器端 three.js 与浏览器 QA；跟插件本身不直接相关 | 给网页项目用（已装 3 项），本插件**不装** |
| **just-add-z** | 角色绑定/动画与逐帧穿模检查；当前插件没有动画 QA | 只作未来“动画质检”观察项，不装 |
| **cxp-character-forge** | 角色立绘 → MMD 整链；依赖 Tripo、Blender + mmd_tools、Houdini | **无许可证，不采用** |

**最值得做的一件事**：给插件加一条**可选的 Sculta 适配器**（显式触发，不改变现有四个工具的心智模型）。先写不侵入的 spike：探测 `sculta` 可执行文件 → 在项目内运行 `.sculta` 脚本 → 回读 GLB/统计 → 产物和日志进项目；不在主包 vendor GPL 代码。

## 1. 插件现在已经有什么（避免重复造）

本仓库有 4 个工具 + 1 个随包 skill（`skills/blender-anything/`，由 `src/skill.js` 的 `registerBundledSkill` 注册），**产品技能不在 `.agents/skills`**。现有流程已经覆盖：
- `ingest`（ffmpeg 优先抽帧/PTS/VFR/首尾帧/测量网格/细节裁切）、证据化 `plan`（confidence/source/scale）、无头 Blender `build`、多视图/对比/lookdev/QA/显式 mask、P0–P3 ledger、`review-preset.json`/`review-recipe.json`、盲评 packet、relative-only grader、`meshAudit`、GLB 回读、build 锁、timeline/snapshot、critic。
- 因此 cc-blender-skill 的参考锁定、多视图拟合、质检队列大部分是**已覆盖的同类物**，只值得补它特有的、我们没有的维度，不值得整套复制。
- 本项目 0.6.0 的架构与许可边界见 `docs/architecture.md` 与 `docs/development-plan.md` §1；新增研究也应遵守“GPL 只借思路、不拷代码；MIT 如抄片段要保留版权/许可”。

## 2. 候选逐项判断

### 2.1 sculta — 唯一建议进入 P1 的候选

**实际是什么**：`wrong-nebula/sculta`，GPL-3.0-or-later；Rust 的 polyhedral/B-Rep 混合建模内核，提供 CLI、WASM 与 MCP。`box | bevel | shell | cut` 的声明式管道、语义选择器、严格模式（布尔近似会回滚并报 `SCULTA_BOOLEAN_APPROXIMATE`）、`inspect` 特征（水密、非流形、体积、genus、壁厚、布尔接触关系）、CPU 四视图 PNG 与 SVG 蓝图；导出 GLB、STEP、3MF、STL、OBJ 等。

**适合插件的原因**
- 插件是“参考图 → 计划 → 建模 → 对比”流程；对**机械件/硬表面**来说，用 bpy 写精确布尔/孔阵列既慢又容易在布尔近似上失误。Sculta 的严格布尔与 mm 单位/STEP 输出补了插件没有的能力。
- 它的 `inspect` 的 watertight / non-manifold / volume / genus / contact graph 思路能与我们现有 `meshAudit` 对齐，不冲突。

**不适合直接落地的原因（必须先承认）**
- 不覆盖 Blender 的有机、雕刻、UV/贴图、灯光、动画、布料；不是全功能 Blender 替代。README 的 .blend 导出还是经可选本地 Blender bridge。
- 仓库 2026-12-02 才创建（快照 15 天），主分支是 0.4.8-dev；API 仍会变。README 的 15.3ms 是厂商数字；本轮只做了一次 WASM 冒烟（Node 24.15：eval 48.9ms、GLB 7.7ms、512 PNG 14.8ms，首次调用包含载入/实例化，**不是**复现 benchmark）。
- GPL-3.0-or-later 与本仓库 MIT 不一致。**不要把 `crates/`、`lib/` 或 SKILL 文本拷进这个 MIT 仓库**。只走外部可选可执行文件（`spawn`，不链接），由用户自己安装；不把它列为 npm 依赖。若未来要 bundle WASM 或二进制，单独走许可评审。

**建议形态（P1，先 spike，后工具）**
1. **零依赖 spike（0.5–1 天）**：新增 `scripts/optional-sculta.mjs`（或 `src/sculta.js` 的 probe 部分），按配置 `scultaPath` / 环境变量 `SCULTA_PATH` / PATH 探测 `sculta --version`。找不到时 `{available:false}`，不改 doctor 的 `ok`。`doctorAction` 增加 `sculta: {available,path?,version?}`（可选字段，向后兼容）。
2. **只跑一个带验收的样品（0.5 天）**：用项目内脚本 `sculta/main.sculta`（如 80×40×8、4 个好孔的 flange）跑 `sculta eval --strict --critique --scene --out ... --render ... --draw ...`；记录 stdout/stderr、退出码、耗时、GLB 字节数和 `readGlbReadback` 统计；先放进 `sculta/runs/<id>/`，不碰现有 `review/acceptance`。
3. **若 spike 通过再暴露工具面（1–2 天）**：在 `blender_anything_run` 的 `action` enum 增加一个可选值（暂名 `sculta`，参数：`script` 项目相对路径、`out` 格式子集）；`src/sculta.js` 用 `spawn` 无 shell 执行、timeout、写日志、被 `exec.signal` 取消；成功后用现有 `readGlbReadback`（`src/glb.js`）回读；timeline 新增 `sculta` kind。**不新增第五个工具**，避免再膨胀 schema。skill 的 `references/` 加一页原创的“何时走 Sculta / 何时回 Blender”决策表。
4. **测试**：无 sculta 时提示明确且不影响 doctor.ok；严格布尔失败时不产文件；成功产物的 GLB 回读 triangleCount>0；不联网；所有写入限于 project_dir。

**验收标准**：一个真实 flange 产出 watertight GLB + PNG + SVG；一个不闭合布尔被严格模式拒绝；`doctor` 显示可选后端缺失但插件其余功能仍全绿；`npm test` 不因没有安装 Sculta 而失败。**非目标**：不用它替代现有 Blender 路径，不支持动画/布料。

**何时值得继续**：若你/用户确实会反复做有尺寸约束的硬表面件（法兰、支架、外壳、底座），继续 W1→W2；若只是参考图生成场景/写实物件，停止在文档层即可。

**本轮已实施（续作，2026-12-18）**：
- 新增 `scripts/optional-sculta.mjs`（仅用已存在的 `runProcess`、`readGlbReadback`；未复制任何 Sculta 代码），提供 `--version` 探测与 `--smoke` 法兰全链；支持 `SCULTA_PATH`/`--path`；`BA_SCULTA_DISABLE=1` 时跳过；找不到时 `available:false, skipped:true` 且 exit 0。`npm run optional:sculta` 已加。
- 新增 `tests/js/optional-sculta.test.mjs`：覆盖 disabled soft-skip 与 `.mjs` 本地 CLI 版本探测；`npm run test:js` 81 pass（含原 79）。
- 实跑（Source CLI `repos/sculta/bin/sculta.mjs`，0.4.8-dev）：probe exit 0；`--smoke` exit 0，`glbReadback = {ok:true, meshCount:1, triangleCount:160, materialCount:1}`，PNG/SVG 也有产物，日志在 `.tmp/sculta-spike/sculta.log`。该次 **没有** 改 doctor、config、tools 或默认 acceptance（与上面的预算一致：先把 spike 放外围；是否进 doctor 待 W2）。
- 未做：严格布尔失败样例、`action=sculta`、doctor 的 `sculta` 字段、真实 native `.exe` 探测（本轮用 local `.mjs` 走 Node 验证）；这些是下一步。

### W5 实施记录（0.7.0）

- 接受决定：**接受** Sculta 作为可选、外部、非默认后端；边界仍然是不复制 GPL 源码/库/WASM/文本，不新增依赖，不自动安装或下载。
- 新增 `src/sculta.js`：`findScultaCli` / `probeSculta` / `scultaAction`；`config.scultaPath` 与 `scultaTimeoutSeconds`；`blender_anything_run` 的 `action=sculta`（`script`、`out` 子集必须含 `glb`、`timeout_ms`）；`doctor` 的 optional `sculta` 字段/非必需 check；`sculta` timeline kind、`project.latestSculta` 与 `status.state.sculta`。
- 契约：始终 `--strict --critique --scene`；成功需 exit 0 + GLB readback `ok` 且 `triangleCount>0` + 请求输出存在；失败不发布输出、不覆盖 latestSculta。默认 acceptance、deliverables、build lock 不变。
- 测试：`tests/js/sculta.test.mjs`（6 个 fake-CLI 测试）+ `tests/js/sculta-live.test.mjs`（2 个可选真实 CLI 测试，无 `SCULTA_PATH` 时 skip）；`docs/verification.md` 记录真实 flange 160 triangles 与 shifted-Boolean exit 3。
- 文档：`skills/blender-anything/references/sculta-optional.md`、SKILL、tool-reference、README/README.zh、usage、architecture、testing、CHANGELOG、NOTICE 已更新。
- 0.7.1 评审修复：doctor probe 不把不存在的 project_dir 当 cwd；abort 抛 `signal.reason`；Windows npm `.cmd`/shim 给可操作诊断；失败结果带 `durationMs`；固定执行 `script.sculta` 快照并按其哈希；发布中途失败回滚；修正 `..` 开头文件名误拒；补 abort/发现/缺失输出/exit 1/零三角/strict 写后清理等测试；独立重写 Sculta 示例夹具与文档措辞。

### 2.2 cc-blender-skill — MIT，只借方法

- 当前是 v1.4.0（commit a2634b5，2026-10-12），30 个 skill 在 `plugin/skills/`，MIT。它默认依赖运行中的 Blender GUI + 官方 Blender Lab MCP 或 ahujasid Blender MCP；每个 `execute_blender_code` 是全新命名空间，靠对象名状态。我们现在是 `bpy` 子进程无头执行，不需要该 MCP。
- 它的 README 自己写明：6 个场景类验证过、Blender 5.1.1 有限验证、完整 225 条触发集与路由未在两边客户端通过；不要把它的 30 个 skill 全装成可信自动化。
- 可借的（文档级，非运行时）：`reference-analysis-validator` 的“角色/可信度清单”、`multiview-fit-loop` 的循环与 `fit-repair-optimizer` 的依赖修复队列、`quality-refinement-autoloop` 的“冻结产物→诊断→再修”、`blender-export` 的导出后回读清单。**不要**复制目录进 `skills/`：会和随包 `blender-anything` 抢触发，且其脚本依赖我们未装的 OpenCV/Blender MCP。
- 若要把文档片段抄进 `docs/reference/`：MIT 可在保留版权/许可下做，但必须补 `NOTICE`；优先自己重写要点，只放链接。
- 价值对 shuyou-taishan：更低（模型已产完）；仅未来重做模型时参考。

### 2.3 MifBlender — 只借架构（许可证是硬边界）

- 快照 1.5.6（commit 3c96a6b），**759 个工具 / 33 个 pack**（不是视频时的 741）。默认 lean 只装载 `find_tools`、`mif_call`、`run_python`，其余用 `MIF_TOOL_PACKS`/`find_tools` 按需发现；每个类型化工具检查参数、调用后回读；一次调用一个 undo（文件写入不在 undo 内），`bl_batch` 多个操作合成一次 undo。
- **许可**：Blender add-on 是 MIT；**MCP server / launcher / plugin 是自定义 source-available license**（可自用/修改，不得售卖/发布修改版；仅可按原样分享官方下载链接）；book 是 CC BY-NC-ND。故：不复制 server 或 book；如果抄 add-on 的代码，才可按 MIT（并补 NOTICE）。本计划不抄任何代码。
- 可借：`lean` 的上下文预算观 → 我们新增 Sculta 只用一个可选 action，不铺 700 个工具；类型校验 + 每次写后返回真实回读 → 作为新工具的失败测试与返回契约；**别借** live GUI 依赖、`run_python` 开放执行、undo 栈模型。我们的 build 是一次性 headless 进程，没有交互 undo。
- 对 shuyou-taishan：无直接关系；不安装。

### 2.4 open-3d-skills — 对插件是下游，不是插件依赖

- 它的 `site-check`、`threejs-scene`、`frame-capture` 已在本工作区装入 shuyou-taishan 的 `.agents/skills/`（见该项目 `docs/SKILLS.md`）。对插件：如果以后加“web preview”/让用户看 GLB 的页面，可以复用 `site-check` 当网页 QA；当前插件无浏览器 UI，不安装、不复制代码。
- 它的三条对插件工程仍有用的原则：skill 自带 scripts/references/assets；先测（帧时间/空白/溢出）再宣称；用一张联系表给人看。可放到未来 `docs/` 的内部清单。

### 2.5 just-add-z — 未来动画 QA 参考；当前不接

- MIT；Claude Code 插件 + 本地 studio（Python 服务 + three.js UI），可选免费引擎要 NVIDIA 与约 86GB，或付费 Tripo；自带 `check-work` 逐帧检查手/脚/衣摆穿模、脚底接触、给 6 帧联系表。
- 我们的模型/插件暂无角色与动画 QA 面；移植其 `motioncheck.js`（MIT）或重写“逐帧度量+联系表+逐字对照需求”作为将来的动画行为验收，才值得。当前不装 `.agents`。

### 2.6 cxp-character-forge — 不采用

- 无 LICENSE 文件（GitHub API license=null），按默认保留所有权利；上游 Tripo 适配也明确未声明许可。不要复制代码、文档文本或脚本进 MIT 仓库，也不要装进 `.agents`。
- 流程还依赖 Tripo 代理密钥（付费）、Charakuru、Blender 5.2 + mmd_tools、Houdini（机器授权）。与泰山文化导览/插件均无交集。最多只留链接作阅读。

## 3. 放哪里、怎么写（文件和目录）

| 内容 | 位置 | 说明 |
| --- | --- | --- |
| 插件给用户的唯一 skill | `skills/blender-anything/`（已有） | 由 `src/skill.js` registerBundledSkill 提供；源文件就是产品。不要把第三方 skill 塞这里 |
| 新增 Sculta 说明（若做 P1） | `skills/blender-anything/references/sculta-optional.md` | 原创：什么时候用 Sculta、如何调用、许可/GPL 提示、失败样例 |
| 已新增 spike | `scripts/optional-sculta.mjs`、`tests/js/optional-sculta.test.mjs`、`package.json` 的 `optional:sculta` | 已完成：外部进程，不 vendor；`src/process.js` + `glb.js` 回读 |
| 下一步适配代码（若做 W5） | `src/sculta.js`、`src/config.js`、`src/index.js`、`src/tools.js`、`tests/js/sculta.test.mjs` | 还没写；外部进程，不 vendor；沿用 `process.js` 的 spawn 风格、`glb.js` 的回读 |
| 开发者本地试验 | `.agents/skills/` **不要放需要交付的 skill** | 当前 DSH 的项目发现根是 `.dsh/skills`（100）和 `.agents/skills`（200），不是 `.agent/skills`；它只影响开发会话，不进 npm 包 |
| 调研与证据 | 工作区 `../3d-skills-research/` | 不提交为插件硬依赖；需要时按 commit 再拉 |

## 4. 路线图与验收

| 优先级 | 工作包 | 产出 | 验收 |
| --- | --- | --- | --- |
| **P1 ✅（spike 完成）** | Sculta probe + 法兰 smoke + 回读 | `scripts/optional-sculta.mjs`；`tests/js/optional-sculta.test.mjs`；`.tmp/sculta-spike/` | **已达成**：无 CLI → skipped exit 0；with local CLI → exit 0，readback 160 triangles；`npm run test:js` 81 pass。doctor 字段与严格失败样例仍待 W2 |
| **P1 → 已接受（0.7.0）** | 接受“可选、外部、非默认”的 GPL-3.0-or-later Sculta；只 argv 调用用户自装 CLI，不 bundle | 已接受并实施 W5：`src/sculta.js`、`action=sculta`、config、doctor optional、timeline、测试与 skill reference；详见本页末尾「W5 实施记录」 |
| **P2 ✅（0.7.0）** | Sculta action + config + timeline + 测试 | `src/sculta.js`、`src/config.js`、`src/index.js`、`src/tools.js`、`src/blender.js`、`src/review.js`、tests | 已完成：假 CLI 测试覆盖成功/strict 失败/回读失败/超时/不可用/doctor；真实 Sculta flange 与 strict exit-3 smoke 通过（见 verification） |
| **P2** | 借 cc-blender-skill 的要点清单 | `docs/reference/` 或 skill references 的原创页 | 不安装 30 个 skill、不引 MCP/OpenCV 依赖；NOTICE 如引用片段则补 |
| **P2** | 借 MifBlender 的 readback 契约 | 新 action 的返回包含实际统计，且有失败测试 | 无“ok 但没有回读”；不复制 server 许可代码 |
| **P3** | 需求出现后再评估网页预览 / 动画 QA | 设计记录 | 不提前引入三个 three.js skill 或 86GB AI 引擎 |

### 不做清单
- 不把 cc-blender-skill 的 30 个 skill 或 MifBlender 的 759 个工具搬进插件（上下文与维护成本、架构不符）；
- 不在 MIT 仓库里复制 sculta（GPL）代码；不复制 MifBlender server（source-available）/book（CC BY-NC-ND）；不碰 cxp 的无许可内容；
- 不给插件新增网络依赖、默认下载、常驻 GUI 或“全能建模”承诺；
- 不把 `.agents/skills` 当成插件交付位置：它只是开发会话的本地发现根。

## 5. 已确证 / 未确证

- 已确证：许可证（从各仓库 LICENSE/README 与 API 读取）；各仓库规模与快照 commit（GitHub API/本地 hash）；Sculta WASM 在 Node 24.15 可 `evalPipe` / `exportMesh` / `renderPng` 并通过水密布尔冒烟；本轮 optional-sculta probe/smoke 经外部 CLI 冒烟成功，`npm run test:js` 81 pass；现有默认工具行为未变。
- 未确证：Sculta README 的 benchmark 速度与“全面替代 Blender”；cc-blender-skill 的 225 触发集和多数宿主路径；MifBlender 的所有 Blender 版本兼容性；本次未运行这些工具的完整安装。不要把 README 自述当成本地复现结果。
