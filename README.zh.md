<p align="center"><img src="assets/icon.svg" width="112" alt="Blender Anything 图标：取景框内的橙色等距方块与播放标记"></p>

<h1 align="center">Blender Anything</h1>

<p align="center"><b>面向 DeepSeek Harness 的证据优先、契约可核验的高精度建模流。</b><br>把视频、照片，或两者与部分高清静态图的组合交给 DSH；<br>它读证据、写可量测的计划、在 Blender 里建模、锁定所用证据、对比渲染，并只在声明的检查成立时导出。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3fb950" alt="MIT license"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DSH-0.3.0--rc.3-4d6bfe" alt="DeepSeek Harness 0.3"></a>
  <a href="https://www.blender.org/download/"><img src="https://img.shields.io/badge/Blender-5.2%20%7C%205.3-f0a33a?logo=blender&logoColor=white" alt="Blender 5.2 | 5.3"></a>
  <a href="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml"><img src="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

[English](README.md) | 简体中文

> **状态：1.0.0 本地工作树（2026-12-29）——证据优先、契约可核验的高精度建模流。** v0.9 与 v1.0 合并交付（不存在 0.9.0 发布）：engine 增至 **39 个只读操作**，新增受约束的单视图平面相机求解（`reference.planar_pose`）；`builtDimensionsMode` 为声明了 `rotation_deg` 的部件启用 **part-frame OBB** 校验（旧回执有显式回退）；`plan.contract.engineChecks` 可在 `compare` 时运行**评审阶段 `visualreport_report` 门**并写哈希绑定回执；`review action=handoff` 写出编号、带哈希的**团队交接快照**；**`blender-craft`** 成为第三个默认技能，可选 **`full` 技能包**加入 `blender-production`。精度运行时可通过 **`BLENDER_ANYTHING_ENGINE_RUNTIME`** 共享并封存树摘要出处，**`npm run benchmark`** 记录已知真值的 OBB 与平面位姿结果。0.8.0 的全部能力（五工具、`plan.contract`、证据锁、严格导出闸门、隐藏控制对盲评、跨轮缺陷注册表、2D 标定量测与 DSH 0.4.0-rc.1 支持）保留。工具链验证在 Windows 上使用 Blender 5.2.1 LTS / 5.3.1 与 Python 3.12：**Node 227 tests / 41 files —— 225 pass，2 个可选 live-Sculta skip，0 fail**；**Python 132 tests OK（skipped=16，均为 ffmpeg/ffprobe，含 24 个相机位姿测试与 3 个本地量测测试）**；**`PRECISION_E2E_PASS`**（七类显式检查、隐式 `evidenceCurrent`、评审阶段门、handoff 快照、篡改评审回执阻断；共享运行时选择由更新后的单元测试覆盖）；**`E2E PASS`**；**`BENCHMARK_PASS`**（含公开的平面相机精度门）；`npm run validate` **128 passed, 0 failed**。当前 DSH profile 已重载：技能目录显示 `blender-anything`、`blender-precision`、`blender-craft`（设置 `BLENDER_ANYTHING_SKILL_PACK=full` 会加载 `blender-production`）；live `blender_anything_engine action=catalog` 返回六族 **39 个操作**（`reference` 10 个，含 `planar_pose`）；live `blender_anything_run action=doctor` 成功（required `precisionEngine=ok`；审查前的 live 调用显示 5 个脚本检查，当前 doctor 检查 7 个脚本）。其余 1.0.0 live 流程通过五工具 harness 与真实 Blender/Python 验证，未重新做完整 live DSH 端到端会话；未进行外部目录/集成验证。已在 26 站泰山场景中实战验证（0.8.0 基线）。插件是 DSH 宿主 bundle（五个工具 + 三个默认技能，可选完整包），不含 GUI 面板，也没有网络客户端。**本 1.0.0 工作树尚未打 tag、未提交 git、未发布 npm，也未作为新的目录投稿推送；最新公开发布仍是 0.7.1，先前的 awesome-dsh-plugin PR #24208 记录属于历史**（见[市场投稿说明](docs/market-submission.md)）。设计背景见[高精度对比与优化记录](docs/precision-comparison-2026-12-29.md)，里程碑记录见[v0.9–v1.0 计划](docs/v0.9-v1.0-plan.md)。

## 你得到什么

| | |
| --- | --- |
| **尊重分辨率的参考摄取** | 抽取带时间码的视频帧与联系表（ffmpeg 单遍优先，OpenCV 兜底），记录真实 source PTS 与 VFR 警告，索引所有图片；每张高清静态图生成四张重叠细节裁切；检测近似重复图片；写出 manifest 与可读的证据台账。可选 `include_edges` 加入首尾帧，可选 `measurement_grid` 生成 100px 坐标网格。 |
| **先于几何的证据化计划** | 记录看到了什么、真实比例从何而来、哪些部件是 `measured` / `estimated` / `guessed`。部件可用 `objects` 映射到 Blender 对象名；`buildInputs` 声明构建会读取的项目内参数/数据文件。校验让证据引用、米制向量与对象映射保持诚实。 |
| **参考平面标定与量测** | `plan action=calibrate` 把一条已知实长与图像上两个像素端点变成 2D `px/mm` 比例（提供多条同平面已知长度时检查一致性）；`action=measure` 再把其他像素对换算成毫米，并可用 `part` + `dimension`（`x`/`y`/`z`）标记以参与契约检查。`references/calibrations.json` 与 `references/measurements.json` 保存输入和记录。它是平面直尺，不是完整相机求解：不校正透视深度或镜头畸变，每个视角要单独标定；受约束的单视图平面目标可用 `reference.planar_pose`（见下）。 |
| **参考分析、审计与平面位姿的精度引擎** | `blender_anything_engine` 提供 `reference`（10 个，含 `planar_pose`）、`fit`、`planning`、`audit`、`assembly`、`visual` 六族、39 个只读操作：图像检视/量测/标注、单视图平面单应与位姿估计、形体/车辆/人体规划、轮廓拟合、网格/连通/间隙/装配审计与视觉报告。每次 `call` 必须给 `project_dir`，回执写到 `evidence/engine/` 并返回由工具托管的产物。输入文件用项目相对或绝对路径，不承诺参考 ID 解析；`manifest` 与 `file`/`file_a`/`file_b` 一样被拒绝；`call` 会在文本中内联 Result JSON（超过 6000 字符截断并提示回执），顶层 `help` 显示 usage、族计数、`denyArgs` 与 `buildOnly`。几何生成、材质、绑定、场景编辑与交付导出仍只在 `build.py` 里经 `ba_precision` / 所选运行时 kernel 进行。 |
| **有向部件坐标系 OBB（新增）** | `plan.contract.builtDimensionsMode` 为 `auto`（默认）、`oriented` 或 `world`。`auto` 下，声明了 `rotation_deg` 的部件由只读本地任务 `local.metrics.oriented_extents` 在声明的部件坐标系（Blender XYZ Euler）中测量，并与 `audit_measure` 在同一个无头 Blender 进程中运行、作为 `oriented` 封入同一份 `iter-NN-measure.json` 回执；其他部件仍用世界 AABB。`world` 保留 0.8.0 的 AABB 行为，`oriented` 要求本地测量存在。有向部件/轴结果写 `frame: "oriented"`。它是部件坐标系盒，不是最小体积 OBB，`rotation_deg` 必须反映真实部件坐标系。部件 id 与对象名按原样精确匹配（仅拒绝全空白；省略/非法对象列表回退 `[part.id]`），`rotation_deg` 必须是 3 个有限数字。无 `oriented` 槽位的旧 v0.8 回执在 `auto` 模式下回退世界 AABB 并显式告警；显式 `oriented` 仍失败。 |
| **评审阶段契约门（新增）** | `plan.contract.engineChecks[]` 接受 `stage: "build"`（默认）或 `stage: "review"` 加 1 起始的 `pair`（1–6）。评审检查目前只允许 `visualreport_report` 与非路径控制参数白名单（如 `px_per_mm`、`targets`、`label`、`iou_pass`、`iou_fail`）；因输入取自绑定评审对，`ref`、`render`、`views` 与受管输出路径会被拒绝。`review action=compare` 运行这些检查，回执写到 `reviews/engine/<reviewId>-<id>.json`、产物写到同名前缀目录，并把摘要、`pairKey` 与回执哈希绑定进 `latestReview` 与 critic 绑定。契约 `engine` 检查同时校验构建回执（来自锁）与评审回执（当前报告/对比图/配对哈希、锁、迭代与运行时摘要）；`manifest` 与其它拒绝键一样递归拒绝；严格导出失败即阻断，篡改评审回执会被检出。构建阶段仍为十个只读 gate op；`requiredReferences`/`minComparePairs` 由 `review`、`critic` 与评审阶段 engine 检查共同执行（声明了这些覆盖项却没有任何执行者会发校验 warning）。 |
| **团队交接快照（新增）** | `review action=handoff` 写出 `reviews/handoffs/handoff-NN.json` 与 `handoff-NN.md`：项目/构建标识、状态摘要、证据锁 SHA-256 与 `evidenceCurrent`、契约/acceptance/清单、最新评审与评审阶段引擎回执、critic 状态、账本摘要、按 `owner` 分组并单列 `unowned` 的未决缺陷、带存在性/字节数/SHA-256 的产物（包含实际构建脚本，包括自定义脚本路径及其哈希）、下一步、告警与限制；`__proto__`/`constructor` 等 owner 名会保留为 JSON own key。它是点时刻快照，不修改计划、锁、渲染或交付物；仅追加一条 `handoff` timeline 事件。 |
| **平面相机位姿（新增）** | `reference.planar_pose`（catalog 地址 `local.camera`，`mode: empty`，仅分析）由 `Z=0` 平面上的 ≥4 组图像/世界对应点求平面单应：Hartley 归一化 DLT + 有界 Levenberg–Marquardt 细化；仅在完整内参时分解 OpenCV 约定相机位姿（`Xc = R Xw + t`，+Z 前、+Y 下；`R` 投影到 SO(3)，正深度解决正反歧义）。返回单应、RMS/最大残差、内参、位姿（`R`、`t`、相机位置、forward/up、位姿 RMS）以及 `estimated` 的 `suggestedPlanCamera`（绝不写入 `plan.json`）。仅用 `focal_px` 内参时，建议相机不含 `focal_length_mm`/`sensor_width_mm`，不能直接保存为 `plan.camera`；可按 `focal_length_mm = focal_px * sensor_width_mm / image_width` 换算，或直接传毫米三件套。限制：单视图、仅 `Z=0` 平面、不求解镜头畸变/skew/主点、非多视 SfM、`plan.camera` 无法表达 roll（以 `upWorld` 为准）。 |
| **环境变量共享运行时（新增）** | 设置 `BLENDER_ANYTHING_ENGINE_RUNTIME` 指向包含 `dsh_blender_runtime` 的 Python 根目录（如已安装的 `dsh-blender-plugin/blender/python`）或直接指向包目录，即可用兼容的共享运行时替代随包运行时。JS 出处记录 `source: "shared"`、绝对 `runtimePath`、源文件 `treeDigest`（排除 `__pycache__`/`.pyc`/`.pyo`；文件原地变化会重新计算）、`fileCount`、`kernelVersion`、`license: null`（未验证的共享树不声明许可证）、`manifestSha256: null` 与 `sourcePackage: "shared-runtime"`；默认仍为 vendored（带 BSD-3-Clause 清单出处）。相对路径的环境变量按仓库根解析（JS 与 Python 一致），不是调用方 cwd。`ba_engine.py`/`ba_precision.py` 读取同一变量，`doctor`/`verifyEngineRuntime` 校验当前选择（detail 显示 `shared` 或 `vendored`），证据锁封存其摘要——共享树变化会使 `evidenceCurrent` 失败。非法路径给出直接修复提示。这是 env-only 设计，不新增配置字段。 |
| **Craft 技能与可选完整包（新增）** | 默认加载三个技能：核心 `blender-anything`（rank 601）、`blender-precision`（602）与新增原创 **`blender-craft`**（603：形体/比例、表面/材质、灯光/呈现、评审/迭代，含独立 NOTICE）。设置 `BLENDER_ANYTHING_SKILL_PACK=full`（逗号分隔、精确匹配，如 `full,other`）后额外加载 **`blender-production`**（604：生产交付、渲染/材质、GLB 回读、交接/账本 owner）。畸形 pack 字段与坏技能会被隔离，仍保留 core 回退。 |
| **已知真值基准（新增）** | `npm run benchmark` 让真实 120 mm 立方体绕 Z 轴旋转 30°，走完整五工具 build/compare/critic/ledger/export 流程，并运行 6 点合成平面相机场景。在实测机器上，世界 AABB 在 x/y 方向多报 **+43.923 mm**，声明的部件坐标系 OBB 读数为 **120/120/120 mm**（误差 0），严格契约与评审阶段 visualreport 门均通过；平面位姿恢复已知相机的误差为 **≈2.05e-15 m**，单应 RMS **≈9.57e-14 px**。平面相机还受公开阈值门禁约束（单应 RMS ≤ 0.01 px、相机位置误差 ≤ 0.001 m、旋转最大绝对误差 ≤ 0.001）；报告写入 `camera.thresholds`、`camera.gateFailures`、`camera.gateOk` 与 `checks.cameraOk`，步骤计时填入 `steps[]`/`durationTotalMs`，门禁失败会以非零退出。评审阶段 visualreport 阈值刻意宽松（`iou_pass=0.01`、`iou_fail=0.001`、`max_missing_frac=0.99`、`max_extra_frac=0.99`），只验证门禁与回执绑定。结果写到 `.tmp/benchmark/known-truth-yawed-cube.json`/`.md`（支持 `--out`、`--keep`）。这是已知真值的链路/精度检查，不是视觉质量评分。 |
| **可复现的 Blender 构建** | DSH agent 写 `build.py`（或传自定义 `script`）；插件在后台 Blender 中从空场景执行，保存 `scene.blend`，统计场景并自动取景渲染预览。`timeout_ms` 必须是 1000–3600000 的整数；`views` 含 `refcam` 但缺 `plan.camera` 时会在启动 Blender 前拒绝。不需要 GUI 桥接或 Blender addon；每次构建都会引导所选精度运行时（默认随包，或经 `BLENDER_ANYTHING_ENGINE_RUNTIME` 共享）。 |
| **证据锁与契约闸门（新增）** | 成功构建后自动运行独立 `audit_measure` 与 part-frame OBB 测量、执行声明的构建阶段 `plan.contract.engineChecks`，并写出 `evidence/lock.json`，绑定计划、参考索引与引用图、标定/量测记录、构建脚本、`buildInputs`、场景、构建/运行摘要、渲染、引擎回执、运行时与工具链。`plan.contract`（版本 1）选择必需检查（尺寸、构建尺寸（含 `builtDimensionsMode`）、Mesh QA、review 覆盖、盲评、账本、引擎检查（构建阶段及 `compare` 时的评审阶段））及容差/阈值；评审阶段回执位于 `reviews/engine/`，并与当前评审哈希绑定。`export` 会在创建交付物之前求值严格契约：未满足时返回 `ok:false, code:"CONTRACT_NOT_MET"`，不写也不覆盖任何交付物；advisory 契约只告警且仍可导出，`status` 中未满足的 advisory 契约保持 `contract.ok=false`，但 `contract` 清单项为 `ok:true`（detail 以 `not met (advisory; export not blocked)` 开头），`readyForExport` 可为 true。若构建后锁创建失败，只返回 warning、不记录锁，绝不伪造成功。 |
| **先过 Mesh QA 再谈美观** | 每次 build 用 bmesh 对求值后的网格做只读体检：non-manifold 边、退化面、孤立顶点、非有限坐标、负缩放、缺失/空材质槽、闭合网格法线内翻。开口曲面的边界边只记录、不判失败。`status` 增加 `meshAudit` 检查项和弱 plan↔bounds 对账。另有独立的 `qualityAudit` 提示空场景、无材质、异常面数与非法边界。 |
| **模型就绪后的 Lookdev** | 给 `build`/`render` 传 `lookdev: true`（或设 `renderLookdev`）得到临时影棚预览：按物体尺寸缩放的 3 盏面光源、中性地面与世界、EEVEE + AgX。只在本次渲染中隐藏场景灯光/世界，所有临时对象渲染后移除，`scene.blend` 不被改写。请在 QA 循环后使用——这是观感预览，不是证据。可选 `lookdev_hdri` 使用本地 HDRI 环境光（不联网）；可选 `qa_style: "clay" | "wire"` 渲染素模/线框 QA，`references/pbr-values.md` 提供 PBR 起始值。 |
| **可复现的操作轨迹** | 每个会改状态的工具调用会追加到 `project.json.timeline`（在没有 `project.json` 的目录上失败不会创建项目）；每次 build 保留 `runs/<runId>/<脚本名>` 与 SHA-256；`status` 跟随实际构建脚本（例如 `scripts/custom.py`），在其于最近一次成功构建后被改动时给出过期警告。项目本地 `.build.lock`（O_EXCL，超过 2× timeout 才回收）让并发 build 返回 `BUILD_BUSY`，不互相踩踏。 |
| **对比，而不是凭感觉** | 用参考 id、编号配对与像素诊断生成并排的参考/渲染对比图。当图像边框是均匀背景时，还会给出 bbox 归一化轮廓 IoU、边界距离与绿/粉缺多叠图（仅形状诊断，不是准确率）。每侧可给 `referenceMask` / `renderMask` 显式 mask 覆盖自动轮廓估计。对比配对、报告与对比图会绑定当前证据锁；重建或重渲染后旧 review 会过期。 |
| **可复制 recipe 与参考相机** | `review-recipe.json` 可复制到另一个项目，以同样的 `dry_run` / `stopOnError` 语义回放；允许的可选步骤含 `build`。`plan.camera`（`position_m`、`look_at_m`、`focal_length_mm`、`sensor_width_mm?`、`confidence`、`source`）启用透视 `refcam` 视角。相机是显式估计、不自动标定，也不声称同机位精度。 |
| **预设、验收与跨轮缺陷注册表** | `review-preset.json` 保存本项目确定性的 `compare` / `render_views` / `export` 步骤；`dry_run` 只返回计划与缺失前提、不写文件，`stopOnError` 默认开启。`review action=status` 从时间线派生 6 项既有验收检查（plan、build 与脚本匹配、Mesh QA、build 后 review、review 后 export、GLB 回读），并求值 `plan.contract`、输出 `contract` 清单项；严格契约失败时 `readyForExport` 为 false，未满足的 advisory 契约保持 `contract.ok=false` 但不阻断导出。`reviewAfterBuild` 忽略 render-gallery compare，且最新 review 属于其它 build 迭代时判 stale（status 的 `review` 清单项也标 stale）；`buildMatchesScript` 使用实际脚本名。`review action=ledger`（schemaVersion 2）维护持久缺陷注册表：全局永不复用 `D-NN` ID、按 ID 部分更新、可选 `carry_forward`、`part`/`owner`，停止建议依据跨轮仍打开的 P0/P1；契约 `ledger` 检查要求最新 ledger 轮次等于当前 build 轮次。 |
| **带隐藏控制对的盲评、调色板与 relative-only grader** | `critic_prepare` 接受 1–8 个真实对与 0–2 个隐藏控制对（至少 2 个真实对且容量足够时默认 1 个；8 个真实对默认 0 个并告警）。控制对复制一张真实参考图作为两侧，绝不在 packet/brief/manifest 中标记；映射只保存在 `reviews/critic-provenance.json`。只有测试了控制对且没有 P0/P1 引用控制图时 health 才为 healthy；缺失/损坏/不匹配来源为 invalid。verdict 可带 `independent`、`reviewSession` 与 lock/review `binding`，契约会要求这些声明；契约声明了评审阶段检查时，该绑定还包含其摘要。`review action=palette` 采样 sRGB 中位色；`grade` 默认算 SSIM，LPIPS/CLIP 仅在已安装时尝试（否则 soft-skip），只做同一 pair 跨轮相对比较，无及格线。 |
| **可选外部 Sculta 后端（GPL，opt-in）** | 用户自行安装 Sculta 后，`blender_anything_run {action: "sculta", script: "sculta/main.sculta"}` 可运行项目内脚本（严格布尔）并校验 GLB/PNG/SVG 输出。Sculta 不随包、不下载、非必需；产物留在 `sculta/runs/<runId>/`，不改变默认 acceptance 与 deliverables。 |
| **外部输入出处** | `plan.reconstruction` 记录外部 mesh、点云、depth 或相机求解的 kind、source、confidence、license、files。`docs/external-tools.md` 说明边界；可选 Khronos glTF-Validator 包装器缺依赖时 soft-skip。 |
| **明确写出局限的交付物** | 导出 `<slug>.blend`、`<slug>.glb`、`manifest.json` 与 `REPORT.md`，包含计划、场景统计、警告、契约结果、证据锁、精度引擎出处、引擎 measure/check 与 review 配对引用。导出后回读 GLB 结构（glTF 版本、scene/node/mesh/primitive、索引三角形、材质与二进制负载）；数量与 build stats 不符时会警告。无 contract 的旧项目仍可导出，manifest 仍会记录已存在的锁。 |

```mermaid
flowchart LR
  V[视频 / 图片 / 高清静帧] --> I[blender_anything_ingest]
  I --> R[带标注联系表、视频帧、细节裁切]
  R --> M[DSH 用 read_image 读取]
  M --> P[blender_anything_plan<br/>标定/量测 + contract]
  P --> B[无头 Blender 执行 build.py<br/>ba_precision / vendored 或共享运行时]
  B --> L[evidence/lock.json<br/>audit_measure + part-frame OBB + 构建阶段检查]
  L --> Q[blender_anything_review compare]
  Q -->|评审阶段 visualreport 门| RE[reviews/engine/<reviewId>-<id>]
  RE --> Q
  Q --> M
  R --> C[critic 控制对 + 跨轮账本]
  L --> C
  C --> E[blender_anything_run export<br/>严格契约闸门]
  Q --> E
  L --> H[review action=handoff<br/>reviews/handoffs/handoff-NN.json/.md]
  Q --> H
  H -. 点时刻快照 .-> E
  S[scene.blend] -. 只读 .-> X[blender_anything_engine call<br/>39 ops 含 reference.planar_pose]
  X -. 回执 .-> L
```

完整步骤见[使用指南](docs/usage.md)，模块关系见[架构文档](docs/architecture.md)。三个技能默认承载方法：`blender-anything` 是核心工作流，`blender-precision` 补充量测、契约、证据锁与盲评纪律（改编自 MIT 许可的上游 `blender-modeling` 方法技能），`blender-craft` 提供形体、比例、材质、灯光与评审迭代的原创手艺指南。设置 `BLENDER_ANYTHING_SKILL_PACK=full` 会额外加载原创 `blender-production` 交付技能。它们由 `skills/manifest.json` 驱动的同一个 provider 提供。

## 快速开始

### 环境要求

- **DSH 0.3.0-rc.3 到 0.4.x**（`engines.dsh: >=0.3.0-rc.3 <0.5.0-0`；当前 DSH 0.4.0-rc.1 profile 已重载并 live 验证 `engine catalog` 与 `run doctor`；0.3.0-rc.3 兼容性记录于更早快照）。
- **Blender 5.2.x–5.3.x** — 以 5.2.1 LTS 与 5.3.1 测试；Blender 4.x 未验证。
- **Python 3.10+**，带 `Pillow`、`NumPy`。
- **视频：** **ffmpeg**（优先；建议同时装 **ffprobe** 以获得精确元数据），或可选的 `opencv-python-headless` 兜底。只有图片时两者都不需要。
- **不需要 addon：** 随包精度运行时是纯 Python，已放在 `vendor/` 下；上游 GPL Blender addon 不随包。也可以选用已安装的兼容运行时（如 `dsh-blender-plugin/blender/python`），通过 `BLENDER_ANYTHING_ENGINE_RUNTIME` 共享；默认仍使用随包运行时。 [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) 仍是可选的交互式 GUI 配套，不是依赖。

视频解码优先使用 ffmpeg。把 `ffmpeg`（以及建议的 `ffprobe`）加入 PATH，或设置 `FFMPEG_PATH` / `FFPROBE_PATH`（也可用配置中的 `ffmpegPath` / `ffprobePath`）。找不到 ffmpeg 时，`auto` 会回退到 OpenCV。

```sh
python -m pip install pillow numpy
# 可选：没有 ffmpeg 时用 OpenCV 兜底
python -m pip install opencv-python-headless
```

### 安装插件

**1.0.0 目前是本地工作树，不是已发布版本。** 请从仓库源码安装（插件是纯 ESM JavaScript，无构建步骤；运行时不依赖 npm）：

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
dsh plugin --profile <profile> add ./dsh-blender-anything
```

在 DSH Desktop 的 **Plugins → Add plugin** 里提供仓库 URL 或本地 checkout。启用后，新会话会获得五个 `blender_anything_*` 工具与三个技能——`blender-anything`、`blender-precision` 与 `blender-craft`；在宿主环境设置 `BLENDER_ANYTHING_SKILL_PACK=full` 还会加载 `blender-production`。新会话（或重载）是确认注册最简单的方式。更新本地 checkout 后重新启用 bundle 行，让宿主重新组合。在当前仓库的开发环境里，也可以用宿主的 `plugin_manager` 安装同样的绝对目录。

最新**已发布** tarball 仍是 0.7.1，不含 0.8.0–1.0.0 功能；只有你确实想装旧版时才使用：

```sh
dsh plugin --profile <profile> add https://github.com/wangxule/dsh-blender-anything/releases/download/v0.7.1/dsh-blender-anything-0.7.1.tgz
```

先检查环境：

```text
blender_anything_run { action: "doctor" }
```

`doctor` 报告 Blender、Python、Pillow、NumPy、ffmpeg 与 ffprobe（含版本）、OpenCV 兜底、随包脚本，以及**必需的 `precisionEngine` 检查**——校验当前选择的运行时：默认是 vendored 目录、全部 186 个文件和树摘要；设置了 `BLENDER_ANYTHING_ENGINE_RUNTIME` 则校验共享树。其 detail 显示 `vendored` 或 `shared`。只有必需检查全过时 `ok` 才为 `true`；可选 Sculta 是否可用不会拉低 `ok`。

### 给它参考素材

在提示中附上或指出文件，说明项目目录，并给出你确知的真实尺寸：

> 用 `D:/refs/nook01` 里的四张高清静帧和 `orbit.mp4` 在 Blender 里建这盏台灯。底座直径 176 mm。项目目录用 `D:/work/nook-lamp`，对照参考图，为底座尺寸和证据声明严格 plan contract，然后导出 GLB。

或者视频 + 高清细节图的混合输入：

> 用 `chair.mp4` 和两张高清细节图重建这把椅子。座面宽 480 mm。项目目录 `D:/work/chair`。告诉我哪些是量出来的、哪些是估计或猜测的，保留证据锁，并给我看对比图。

agent 会调用 `blender_anything_ingest`，用 `read_image` 看生成的联系表，写证据计划，写 `build.py`（可选使用 `ba_precision` 或所选运行时），对照对比图迭代，做独立评审并导出。你可以随时用 `blender_anything_review {action: "status", project_dir}` 查看状态；声明了契约时结果包含 `contract` 与 `state.readyForExport`。

## 五个工具

| 工具 | 作用 |
| --- | --- |
| `blender_anything_ingest` | 由图片和/或视频创建或扩展项目：抽视频关键帧、联系表、高清细节裁切；检测重复图片；写 `references/reference.json` 与 `EVIDENCE.md`。 |
| `blender_anything_plan` | `action: "save"` 校验证据计划（含 `parts[].objects`、`buildInputs` 与 `contract`）并写 `plan.json` + `plan.md`；`action: "get"` 读取并重新校验。`action: "calibrate"` 由单张图同一平面上的已知长度求 2D `px/mm`；`action: "measure"` 用该标定把像素对换算成毫米，可标记 `part` + `dimension`。两者都返回可直接粘贴的 plan 证据。 |
| `blender_anything_engine` | `action: "catalog"` 列出六族 / 39 个只读操作（含 `reference.planar_pose`）；`action: "help"` 返回签名、模式、约束与评审契约元数据；`action: "call"` 在全新无头 Blender 进程中运行一个操作。`call` 必须给 `project_dir`，拒绝输出路径与文件选择器参数（含 `manifest`），写 `evidence/engine/call-NN-<op>.json` 并返回产物；Result JSON 也会内联到文本中（超过 6000 字符截断并提示回执），顶层 `help` 打印 usage、族计数、`denyArgs` 与 `buildOnly`。gate 操作给 pass/fail verdict，分析操作只完成并给数值。它以只读方式读取 `scene.blend` 并校验哈希，不能创建/编辑几何、材质、绑定、场景或导出。 |
| `blender_anything_run` | `action: "doctor"` 检查环境、七个随包脚本与当前 vendored 或共享运行时的必需完整性（共享失败会明确标注）；`"build"` 执行所选 `script`（默认 `build.py`）、渲染预览、自动跑 `audit_measure` + part-frame OBB 测量与构建阶段契约 `engineChecks` 并写证据锁；`"render"` 重新渲染，并在锁的 iteration 匹配时仅刷新渲染槽位；`"export"` 在求值 plan contract（含评审阶段检查回执）与 GLB 回读后写 `.blend`、`.glb`、`manifest.json` 与 `REPORT.md`；可选 `"sculta"` 调用外部 CLI。`build`/`render` 接受 `engine`（`"workbench"`/`"eevee"`）、`lookdev`、`qa_style` 与本地 `lookdev_hdri`；`refcam` 缺 `plan.camera` 会在启动 Blender 前失败，`build.timeout_ms` 需为 1000–3600000 的整数。 |
| `blender_anything_review` | `action: "compare"` 由 `pairs` 生成参考/渲染对比图（不传则只生成渲染 gallery），把配对/报告/对比图绑定当前锁，并运行声明的评审阶段契约检查；`action: "status"` 返回清单、既有 acceptance、求值后的 `contract` 与下一缺失步骤（来自其它 build 迭代的 review 会标 stale；未满足的 advisory 契约保持 `contract.ok=false` 但清单项 ok 且不阻断导出）；`action: "preset"`/`"recipe"` 对项目本地工作流做 dry-run/保存/执行；`action: "ledger"` 把 P0–P3 缺陷记入跨轮注册表；`action: "palette"` 采样颜色；`action: "critic_prepare"`/`"critic_record"` 实现带隐藏控制对与 provenance 的盲评；`action: "grade"` 运行 relative-only 指标；`action: "handoff"` 写出编号、带哈希的团队交接快照（`reviews/handoffs/handoff-NN.json`/`.md`）。 |

每个工具返回结构化结果：`ok`、`summary`，可选 `warnings` 与 `nextSteps`。Blender 构建或导出失败会以 `ok: false` + 日志路径与尾部返回，而不是抛异常。字段与计划格式见[工具参考](skills/blender-anything/references/tool-reference.md)、[计划指南](skills/blender-anything/references/plan-and-evidence.md)与[精度技能](skills/blender-precision/SKILL.md)。

## 台灯示例

仓库带有原创、完全程序化生成的参考包 [`examples/desk-lamp`](examples/desk-lamp)：**NOOK 01** 圆顶台灯的四张 1600 px 静帧（主视角、正面、左侧轮廓、后右 3/4）和一段 4 秒 360° 环绕视频。参考包、truth 场景与渲染均为 MIT 许可，仅由代码创作，不含第三方贴图、模型或 HDRI。

![台灯示例产生的参考/渲染对比图](assets/screenshots/02-compare-sheet.jpg)

*工作流生成的对比图：左边是参考（或细节裁切），右边是 Blender 预览。报告里的像素统计只是粗略诊断，不是准确率评分。*

- [`examples/desk-lamp/BRIEF.md`](examples/desk-lamp/BRIEF.md) — 参考说明、尺寸、机位与验收点。
- [`examples/desk-lamp/reference`](examples/desk-lamp/reference) 与 [`examples/desk-lamp/video`](examples/desk-lamp/video) — 提供给 agent 的输入。
- [`examples/desk-lamp/solution`](examples/desk-lamp/solution) — 示例 plan 与构建脚本。
- [`examples/desk-lamp/truth`](examples/desk-lamp/truth) — 生成参考包的源 Blender 场景与渲染脚本（只用于对照，不要当作参考提前交给建模 agent）。

用一条命令在临时项目上跑完整流程：

```sh
BLENDER_PATH=/path/to/blender npm run test:e2e
BLENDER_PATH=/path/to/blender npm run test:e2e:precision   # 契约、锁、critic 控制对、严格导出、输入篡改
```

## 配置

所有字段都可选；写在 profile 的 cordis patch 的 bundle 配置行中（或宿主提供的插件配置界面）。

| 字段 | 默认 | 用途 |
| --- | --- | --- |
| `blenderPath` | 空 → 自动 | 显式 Blender 可执行文件路径。环境变量：`BLENDER_ANYTHING_BLENDER` / `BLENDER_PATH`。 |
| `pythonPath` | 空 → 自动 | 显式 Python 3.10+ 解释器。环境变量：`BLENDER_ANYTHING_PYTHON` / `PYTHON`。 |
| `ffmpegPath` | 空 → 自动 | 显式 ffmpeg 可执行文件。环境变量：`FFMPEG_PATH` 或 `BLENDER_ANYTHING_FFMPEG`。 |
| `ffprobePath` | 空 → 自动 | 显式 ffprobe 可执行文件；ffmpeg 元数据回退时可选。环境变量：`FFPROBE_PATH` 或 `BLENDER_ANYTHING_FFPROBE`。 |
| `scultaPath` | 空 → 自动 | 可选外部 Sculta CLI 路径（GPL-3.0-or-later；不随包）。环境变量 `SCULTA_PATH`，也会搜 PATH；`BA_SCULTA_DISABLE=1` 强制关闭。 |
| `scultaTimeoutSeconds` | `120` | 单次可选 `action=sculta` 超时（10–3600 秒）。 |
| `videoBackend` | `auto` | 视频解码器：`auto`（ffmpeg 优先，OpenCV 兜底）、`ffmpeg` 或 `opencv`。 |
| `videoSampleFps` | `1` | `maxVideoFrames` 封顶前的每秒目标采样帧数（0.1–30）；短片可调高以增加采样密度。 |
| `maxVideoFrames` | `12` | 每个视频最多抽取的关键帧数（1–60）。 |
| `highResolutionMinEdge` | `1600` | 判定高清并生成细节裁切的长边像素阈值。 |
| `blenderTimeoutSeconds` | `480` | 单次构建或渲染超时。 |
| `renderSize` | `800` | 方形预览像素尺寸（256–2048）。 |
| `renderViews` | `front, right, back, iso` | 默认视角；另支持 `left`、`top`、`iso_back`、`refcam`（需要 `plan.camera`）。 |
| `renderEngine` | `workbench` | 预览引擎：`workbench`（材质视口色）或 `eevee`（场景材质、纹理、world 与灯光；缺灯/缺 world 时临时补齐）。 |
| `renderLookdev` | `false` | 默认启用可选 lookdev 影棚（临时三点面光、中性世界/地面），该次渲染隐含 EEVEE；单次 `lookdev` 可覆盖。 |

```yaml
- id: dsh-blender-anything
  name: dsh-blender-anything
  config:
    blenderPath: 'D:\tool\Blender 5.3\blender.exe'
    renderSize: 800
```

仅环境变量开关（不是配置字段；共享运行时按设计为 env-only）：

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `BLENDER_ANYTHING_ENGINE_RUNTIME` | 未设置 → 随包 `vendor/python` | 可选的共享精度运行时根目录，需包含 `dsh_blender_runtime`，也可直接指向包目录（例如已安装的 `dsh-blender-plugin/blender/python`）。出处记录 `source: "shared"`、绝对 `runtimePath`、源文件树摘要（排除 `__pycache__`/`.pyc`/`.pyo`；文件原地变化会重新计算）、`fileCount`、`kernelVersion`、`license: null`（未验证的共享树不声明许可证）、`manifestSha256: null` 与 `sourcePackage: "shared-runtime"`；相对路径按仓库根解析，不是调用方 cwd。证据锁封存所选运行时。取消设置即回到随包运行时；非法路径给出直接修复提示。 |
| `BLENDER_ANYTHING_SKILL_PACK` | 未设置 → 三个技能 | 逗号分隔的 pack token；`full`（精确匹配，如 `full` 或 `full,other`）加载可选的 `blender-production` 技能（rank 604）。只影响技能发现，不改变工具或项目行为；畸形 pack 字段会隔离并告警。 |

非法配置会在 bundle 加载时明确报错。空路径按环境变量、PATH、项目 `.venv` 与常见 Windows/macOS/Linux 安装位置自动发现；ffmpeg 还遵循 `FFMPEG_PATH` / `FFPROBE_PATH`，配置了不存在的路径会在 doctor/ingest 明确报错。
`renderEngine` 是 `build` 与 `render` 的默认引擎；给 `blender_anything_run` 传 `engine` 可对单次调用覆盖。`renderLookdev` 默认开启临时 lookdev 影棚；传 `lookdev: true/false` 可单次覆盖（lookdev 隐含 EEVEE，且只在本次渲染隐藏场景灯/世界）。`blender_anything_ingest` 可用 `max_video_frames`（1–60）与 `video_sample_fps`（0.1–30）单次覆盖 `maxVideoFrames` 与 `videoSampleFps`。`videoBackend` 选择视频解码器；每个视频源记录实际使用的后端。会改状态的操作会写入 `project.json.timeline`；`review action=status` 返回最近事件与 build 脚本 hash 对比。

## 它不是

- **不是摄影测量，也不是多视重建。** 由 DSH 模型读图并写构建脚本；工作流不做多视相机轨迹求解或从像素重建曲面。标定只是 2D 图像平面直尺；`reference.planar_pose` 增加受约束的单视图平面单应/位姿求解（仅 `Z=0` 平面目标、位姿需要完整内参、不求解畸变/skew/主点、绝不写入 `plan.camera`）。
- **不是一键生成，也不保证精确。** 它是一套有纪律的流程：摄取、读图、标定、计划、构建、对比、修正、锁定、导出。背面、内部与看不到的接缝是猜测，应如实标注。它更适合家具、台灯、硬表面物体、房间与建筑立面，而不是树叶、水、烟、人群或细布料。
- **不是质量分。** 既有 acceptance 只检查流程证据；`plan.contract` 只检查它显式列出的尺寸与检查。契约通过不代表未列出的材质、颜色、灯光或艺术质量达标。未声明 `rotation_deg` 的部件按世界轴 AABB 计算；声明了 `rotation_deg` 的部件可用声明的部件坐标系盒（`builtDimensionsMode`，默认 `auto`），但它不是最小体积 OBB，且依赖所声明的坐标系。
- **不是 GUI 桥接。** 没有 addon，也没有视口串流。预览是自动取景的正交图——默认 Workbench，也可用 `renderEngine: eevee` / `engine: "eevee"` 走 EEVEE——不匹配参考相机。需要交互式 GUI 时使用可选的 `dsh-blender-plugin`；其 Python 运行时也可通过 `BLENDER_ANYTHING_ENGINE_RUNTIME` 选用。
- **没有遥测，也没有网络客户端。** 参考素材留在项目中；当前 DSH 模型通过 `read_image` 读取生成的图像。构建脚本是任意本地 Python，会以你的用户权限运行；请像审查任何生成代码一样审查它。

## 路线图与发布状态

v0.9 与 v1.0 已在本 1.0.0 工作树**实现**；v0.9 功能随 1.0.0 一起交付（不存在 0.9.0 发布）：

- **v0.9 已交付：** 部件坐标系 OBB 测量（`builtDimensionsMode`）、评审阶段契约检查（绑定配对的 `visualreport_report`）、团队交接（`review action=handoff`）与 `blender-craft` 技能。
- **v1.0 已交付：** 可选环境变量共享运行时（`BLENDER_ANYTHING_ENGINE_RUNTIME`）、平面相机位姿（`reference.planar_pose`）、已知真值基准（`npm run benchmark`）、含 `blender-production` 的可选 `full` 技能包，以及发布元数据/文档/测试。

后续可能方向（未实现，不承诺时间）：更多可进入评审契约的操作与多检查评审门；多视相机/SfM 与真实镜头畸变标定（外部工具如 COLMAP 仍是文档化路径）；跨 Blender 版本的受控基准与两插件同题对比；更广的共享运行时兼容性覆盖；更完整的 production 包。

本工作树尚未交付：npm 发布、1.0.0 tag/tarball 或 git 提交、外部目录 PR 更新，或跨 Blender 版本的受控基准。可选 Sculta 适配器是用户自行安装的 GPL CLI，绝不随包；vendored 运行时只是 BSD-3 Python，不包含 GPL addon。

## 项目产物

```text
<project_dir>/
  references/         reference.json, EVIDENCE.md, contact-sheets/, frames/, closeups/, grids/, calibrations.json, measurements.json
  plan.json, plan.md  有证据的计划，可含 objects/buildInputs/contract
  build.py            可复现的 bpy 构建脚本（可用 ba_precision 或所选运行时）
  scene.blend         最近一次成功构建
  renders/iter-NN/    预览 PNG + report.json
  reviews/            compare-NN.jpg/.json, render-sheet-NN.jpg/.json, critic-NN/, critic-provenance.json, critic-verdicts.json, iterations.json, engine/, handoffs/
  evidence/lock.json  最近一次成功构建封存的证据锁
  evidence/engine/    iter-NN-measure.json（世界 AABB + 有向部件坐标系尺寸）、iter-NN-<check>.json 构建契约回执、call-NN-<op>.json + call-NN-<op>/ 引擎回执/产物
  runs/<runId>/       build/render/export 日志 + summary.json；build.py 快照 + 脚本 hash
  deliverables/       <slug>.blend, <slug>.glb, manifest.json, REPORT.md
```

随包资源：`skills/manifest.json` 驱动三个默认技能（`blender-anything`、`blender-precision`、`blender-craft`）与可选的完整包技能 `blender-production`；`vendor/python/dsh_blender_runtime/` 是 186 个文件的 BSD-3 运行时；`vendor/VENDOR.json` 记录全部文件哈希与树摘要；`vendor/licenses/` 保留上游许可；`skills/blender-precision/LICENSE` 与 `NOTICE.md` 保留精度技能改编的 MIT 出处；`skills/blender-craft/NOTICE.md` 与 `skills/blender-production/NOTICE.md` 记录其原创 MIT 归属。

## 文档

- [使用指南](docs/usage.md) — 安装、配置、契约、OBB、评审阶段门、交接、共享运行时、平面位姿、证据锁、引擎调用、控制对、账本注册表、恢复与测试命令。
- [架构](docs/architecture.md) — 模块、DSH 集成、v0.8–v1.0 数据流、契约求值、锁校验、运行时选择与安全边界。
- [v0.9–v1.0 开发计划（已完成）](docs/v0.9-v1.0-plan.md) — OBB、评审阶段检查、交接、craft/完整包、共享运行时、平面位姿与基准的逐里程碑记录。
- [验证记录](docs/verification.md) — 实际运行过的验证，含 1.0.0 addendum 与更早的 0.8.0 addenda。
- [测试指南](docs/testing.md) — 测试层级、精度 E2E、命令与已知缺口。
- [后续开发计划（0.3+）](docs/development-plan.md) — 早期 FFmpeg/`blender-anything` 对照与长期建模路线图。
- [外部重建与相机求解输入](docs/external-tools.md) — 外部派生资产进入 plan 的出处规则、内置平面位姿边界与工具/许可说明。
- [先行研究](docs/prior-art.md) — 从 blender-anything 与 dsh-blender-plugin 学到的机制与教训。
- [市场投稿说明](docs/market-submission.md) — dsh-market / awesome-dsh-plugin 收录清单、历史发布记录与 1.0.0 本地工作树条目。
- `skills/blender-anything/` — 核心工作流 skill 与参考（[计划/证据](skills/blender-anything/references/plan-and-evidence.md)、[构建指南](skills/blender-anything/references/build-guide.md)、[复查清单](skills/blender-anything/references/review-checklist.md)、[工具参考](skills/blender-anything/references/tool-reference.md)、[PBR 取值 / QA](skills/blender-anything/references/pbr-values.md)、[可选 Sculta](skills/blender-anything/references/sculta-optional.md)）。
- `skills/blender-precision/` — 改编自 MIT 上游 `blender-modeling` 方法技能的精度技能：[SKILL.md](skills/blender-precision/SKILL.md)、参考文档、helpers、[LICENSE](skills/blender-precision/LICENSE) 与 [NOTICE](skills/blender-precision/NOTICE.md)。
- `skills/blender-craft/` — 原创 craft 技能：[SKILL.md](skills/blender-craft/SKILL.md)、[形体与比例](skills/blender-craft/references/form-and-proportion.md)、[表面与材质](skills/blender-craft/references/surface-and-material.md)、[灯光与呈现](skills/blender-craft/references/lighting-and-presentation.md)、[评审与迭代](skills/blender-craft/references/review-iteration.md) 与 [NOTICE](skills/blender-craft/NOTICE.md)。
- `skills/blender-production/` — 可选完整包的生产交付技能：[SKILL.md](skills/blender-production/SKILL.md)、[渲染与材质](skills/blender-production/references/render-and-materials.md)、[导出与回读](skills/blender-production/references/export-and-readback.md)、[交接与团队](skills/blender-production/references/handoff-and-team.md) 与 [NOTICE](skills/blender-production/NOTICE.md)；仅在 `BLENDER_ANYTHING_SKILL_PACK=full` 时加载。
- [技能集成评估](docs/skill-integration-plan.md) — 早期技能取舍与已接受的可选外部 Sculta 边界。
- [Blender 5.3.1 兼容性与开源方案扫描](docs/open-source-survey-2026-12-28.md) — 5.3.1 实测与值得吸收的候选，附 1.0.0 后记。
- [高精度建模对比与优化记录（2026-12-29）](docs/precision-comparison-2026-12-29.md) — 与 dsh-blender-plugin 的高精度能力对比、本次改进与后续路线，附 0.8.0 与 1.0.0 后记。
- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [更新日志](CHANGELOG.md) · [许可证](LICENSE) · [NOTICE](NOTICE)。

## 开发

```sh
npm ci
npm run test:js                 # Node 单元测试（契约、OBB、评审检查、交接、运行时、critic、账本、engine、vendor、技能）
npm run test:py                 # Python 媒体、对比、调色板、grader、相机位姿与真实 Blender 测试
npm run test:e2e                # 台灯示例 ingest → plan → build → compare → export
npm run test:e2e:precision      # 契约/锁/评审阶段/handoff/critic/严格导出/输入篡改/回执篡改 E2E
npm run benchmark               # 已知真值旋转立方体 OBB + 平面位姿基准（.tmp/benchmark）
npm run validate                # 校验包 manifest、bundle patch、locale、图标、skill 与必需文件
node scripts/vendor_engine.mjs --check   # 对照 vendor/VENDOR.json 校验随包运行时
npm run optional:gltf -- <file.glb>      # 可选 Khronos glTF-Validator；未安装时 soft-skip
npm run optional:sculta -- --smoke       # 可选 Sculta spike；SCULTA_PATH 缺失时 soft-skip
```

开发需要 Node 24；运行时只用 DSH 宿主模块与 Node 内置模块。插件源码是纯 ESM，无需编译。Python 测试使用 Pillow 与 NumPy；用 OpenCV 生成视频夹具并覆盖 ffmpeg 与 OpenCV 两种解码（缺少 ffmpeg 时跳过 ffmpeg 专用测试）；Blender 测试需要真实 Blender 5.2 或 5.3 可执行文件（`BLENDER_PATH`）。精度 E2E 还需要真实 Blender，并覆盖全部七项声明契约检查、隐式 `evidenceCurrent`、评审阶段 `visualreport_report` 门、`handoff` 快照与篡改评审回执阻断；可选完整技能包通过 `BLENDER_ANYTHING_SKILL_PACK=full` 验证；共享运行时选择由单元测试覆盖（`runtime-shared`：相对路径、`license:null`、原地重算与非法路径；此前以 `vendor/python` 跑过完整共享 E2E，审查修复后未重跑）。`npm run benchmark` 增加公开的平面相机精度门并记录步骤计时。当前总数：**Node 227 tests / 41 files（225 pass，2 个可选 live-Sculta skip，0 fail）**、**Python 132 tests OK（skipped=16，均为 ffmpeg/ffprobe，含 24 个相机位姿与 3 个本地量测测试）**、**validate 128 项**。各层与已知缺口见 [docs/testing.md](docs/testing.md)。

## 致谢与许可证

Blender Anything 使用 MIT 许可证，不是 fork。它在明确标识的位置**包含**第三方源码：

- 未修改的 BSD-3-Clause Python 运行时 `dsh_blender_runtime` 3.1.0-alpha.2.1，来自 [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin)，vendored 于 `vendor/python/dsh_blender_runtime/`（186 个文件，按 Unicode 码点排序的 treeDigest `sha256:b1f1023d47fdd4ec55d216e38e2d476c4f90f3e1b8a88180ea2f85e20fc2de26`；`vendor/VENDOR.json` SHA-256 `ee44f4c119ccd612dff654894f65a605b677aa0560eb8df98c41632fb0168d55`），许可见 `vendor/licenses/`，清单见 `vendor/VENDOR.json`。早期 0.8.0 文档记录的是排序规范化前的 `e49604308…`。上游 GPL-3.0-or-later Blender addon **不随包**。
- MIT 许可的上游 `blender-modeling` 方法技能（Copyright © 2026 sixtyseven67，本身派生自 MIT 项目），经大幅改编重写为 `skills/blender-precision/`；保留上游 `LICENSE` 与 `NOTICE.md`。其 helper 文件复制自该 MIT 技能，而非 GPL addon。
- `skills/blender-craft/` 与 `skills/blender-production/` 是本项目为自身工作流编写的原创 MIT 技能；其 `NOTICE.md` 说明未复制任何 GPL 或未授权上游文本、脚本或资产。`blender-production` 仅在 `BLENDER_ANYTHING_SKILL_PACK=full` 时加载。
- 设计思路来自 [blender-anything](https://github.com/TiElixir/blender-anything)（MIT）、[dsh-blender-studio](https://github.com/STARDUSTLC666/dsh-blender-studio)（MIT）、[EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills)（MIT）、[achimala/dream-loop](https://github.com/achimala/dream-loop)（MIT），以及 dsh-blender-plugin（BSD-3-Clause）的 DSH 集成实践。
- 可选 Sculta CLI 为 GPL-3.0-or-later，由用户自行安装，绝不随包或下载。

详见 [NOTICE](NOTICE)、[docs/prior-art.md](docs/prior-art.md)、[skills/blender-precision/NOTICE.md](skills/blender-precision/NOTICE.md) 与 [vendor/VENDOR.json](vendor/VENDOR.json)。

Blender 是 Blender Foundation 的商标。本项目与 Blender Foundation 无关联，也未获其背书。
