# 后续开发计划（0.3+）— 视频处理、Studio 借鉴与写实建模

日期：2026-12-18 · 基于对本工程的 0.2.1 快照、`D:\project\ai\blender-anything`（`4b9a32c`）和 `D:\project\ai\dsh-blender-studio`（v0.6.2，`6466625`）的只读审阅，以及 2026-12-18 的公开资料检索。

## 0. 结论

1. **视频帧处理的下一层收益是“可证明的时间语义 + 边界稳定 + 元数据”，不是照搬更多抽帧。** `blender-anything` 的视频代码只有 74 行的 `frames.py`；真正值得学的是它的灰度 ramp 时序回归测试（帧 k 对应 `(k-1)/fps` 秒）和把 `creation_time` / `color_transfer` 暴露给模型。它的单遍 `fps` 滤镜和 contact sheet 分页也值得后续借鉴。
2. **`dsh-blender-studio` 值得借的是工程账本、build 脚本快照、确定性验收与（以后）项目本地的验收预设；不值得整套搬。** 它的约 4.4 万行里大部分是 Workbench UI、模板/范例生成器、Live Bridge 和资产库，与本工程“host-only、`project_dir` 即边界、无 UI、无网络、模型写 `build.py`”的定位冲突。
3. **写实度最该先补的是可测性：轮廓对比 → Mesh QA → Lookdev 预设 → 迭代协议/参考相机。** 不需要引入 PyTorch；Pillow + NumPy + Blender 自带 bmesh 就能做出可操作的版本。外部生态仅作为方法论来源（并注意 GPL 只借思路、不拷代码）。

本轮已经落地（0.3.0）的视频与工作流改进见 §2.1 和 §3.3；0.3.1 落地了 §4 第一项 P0 的轮廓对比 v1；0.3.2 落地了 §4 第二项 P0 的 Mesh QA v1 与 plan↔bounds 弱对账；0.3.3 落地了 §4 第三项 P0 的 lookdev 预设 v1 与 Mesh QA 的导出后 GLB 回读；0.4.0 落地了 §4 的迭代协议 v1（P0–P3 rubric、`reviews/iterations.json` 缺陷台账、停止建议）、`review-preset.json` + dryRun/stopOnError、acceptance 检查与 `build.lock`。0.5.0 落地了可复制的 `review-recipe.json`（可选 build、跨工程 dry-run 一致）与 `plan.camera` + `refcam` 透视视角。0.6.0 完成深度补全：§2.2 的 FFmpeg 单遍抽帧/分页/PTS/VFR/测量网格/首尾帧全部落地；PBR 取值表、调色板取样、clay/wire QA、质量审计、可选本地 HDRI、显式 silhouette mask、独立 blind critic、可选 relative-only grader、`plan.reconstruction` 外部出处与可选 glTF 验证脚本也已落地。按路线图剩余项均已实现；后续只保留明确不做的方向（自动相机求解、默认联网/下载、全局库、0–100 质量分等）。0.7.0 依据 `docs/skill-integration-plan.md` 的结论，**接受** Sculta 作为可选、外部、非默认的 GPL-3.0-or-later 后端，完成 W5（`src/sculta.js`、`action=sculta`、config、doctor optional、timeline、测试与 skill reference）；不复制 GPL 代码、不新增依赖。

## 1. 许可与引用边界

| 来源 | 版本/版权 | 许可 | 我们怎么用 |
| --- | --- | --- | --- |
| `D:\project\ai\blender-anything` | `4b9a32c`，Copyright (c) 2026 BLENDER-ANYTHING contributors | MIT | 既有 NOTICE 已记“ideas adopted”；本轮采用其 ffmpeg 时序测试思路、元数据思路与分页建议，均为重写实现，没有复制代码。 |
| `D:\project\ai\dsh-blender-studio` | v0.6.2，Copyright (c) 2026 stardustlc | MIT | 借鉴 project timeline、build 脚本快照、验收预设等**设计**；本轮实现是原创代码。已把该仓库加入 NOTICE 的 prior-work 列表。 |
| 外部资料（见 §4） | 2026-12-18 检索快照 | 多为 MIT / Apache-2.0；GPL 项只做链接与概念参考 | 不把 GPL 代码（fSpy、mcp-for-blender、PyMeshLab 等）拷入本 MIT 仓库；不引入默认网络下载与 PyTorch 依赖。 |

MIT 允许借鉴和复用，只要保留版权与许可声明。本工程当前没有复制上述两个仓库的源码；若未来复制片段，须在文件头和 NOTICE 注明来源、版权与版本/commit，并在 NOTICE 保留 MIT 许可声明。不要使用 studio 的商标化范例名称（如品牌名）或截图。

## 2. `blender-anything` 的 FFmpeg 处理：学到了什么

参考仓库的视频逻辑只有 `skills/blender-anything/scripts/frames.py`：ffprobe 读 JSON，单条 ffmpeg 命令 `-vf fps=<fps>:round=up -q:v 2` 输出整组帧；`frames.py:22-23` 的注释记录了一个真实 bug：ffmpeg `fps` 滤镜默认会把画面取晚约 0.1 s，`round=up` 修了它。`tests/test_frames.py:1-23` 用“每帧灰度 +2”的 ramp 视频，反推抽到的帧是否等于 `(k-1)/fps` 秒。参考实现还打印 `creation_time`（UTC）与 `color_transfer`，先判断“什么时候拍、什么光”。

与我们的 0.2.1 实现对比后，最值得学的是**测试方法**与**把不确定性暴露出来**；我们的 probe 完整度（rotation / fps / duration / frameCount）原本已超过参考。

### 2.1 已在 0.3.0 采用

- **`videoSampleFps` config + `video_sample_fps` per-call**：默认 1.0，`nFrames = min(maxVideoFrames, ceil(duration × videoSampleFps))`。默认行为不变；短片段可提高到 2–4 fps，并配合 `max_video_frames` 提高上限。参考实现默认 4 fps 是相机求解场景，我们不盲从。
- **时序回归测试**：`test_media.py` 的 `test_ffmpeg_sample_times_land_within_one_source_frame` 用 30 fps 灰度 ramp 验证抽样时间与像素对应（误差 ≤1 源帧）；另有 10 fps 纯色块与 4 帧时间断言，分别覆盖颜色/时间范围。
- **时长优先级**：ffprobe 报告的视频流 `duration` 优先于容器 `duration`；音频拖尾场景不再把末个采样点放到视频流之外。`containerDurationSeconds` 单独记录。
- **尾帧容错**：目标先 clamp 到 `duration - 0.5/fps`；某点取不到帧时最多回退 1–2 个源帧重试，并记录实际使用的时间，而不是让整个 ingest 因一个尾部点失败。
- **运行期回退**：`auto` 模式下 ffprobe 失败先退 ffmpeg banner；probe 或抽帧仍失败时改用 OpenCV，记录 `fallbackFrom: "ffmpeg"` 和 warning；`videoBackend` 改为实际使用的 `opencv`。强制 `ffmpeg` 仍会明确失败。
- **时间/色彩元数据**：source 可选记录 `creationTime`、`colorTransfer`、`colorPrimaries`、`colorSpace`、`pixelFormat`、`rotation`、`containerDurationSeconds`、`fallbackFrom`。对 PQ/HLG 或 10-bit 以上源发出 **HDR → 8-bit JPEG 是 SDR 近似** warning（不做 tonemap）。
- **rotation 显式记录**：source 记录 `rotation`；90/270 宽高交换；测试扩展到 270° 并检查 source 与 frame 尺寸一致。
- **清理**：删除未使用的 `_extract_video_frames_ffmpeg`；保留测试数据生成器与少量小辅助函数。

### 2.2 留到后续的 FFmpeg 改进（0.6.0 已全部落地）

> **0.6.0 已落地：** 单遍 ffmpeg `split`/`trim`/`showinfo` 抽帧（失败回退逐 target `-ss`）；18 格分页联系表（首页保持 `video-01.jpg`，后页 `video-01-02.jpg`）；`sourceTimeSeconds` 真实 PTS 与 `timeConfidence`；avg/r fps 的 `variableFrameRate` 警告与 OpenCV 计时不可信提示；可选 100px 测量网格 `derived.grids`；`include_edges` 首尾帧。

| 优先级 | 事项 | 原因/验收 |
| --- | --- | --- |
| P2 | **单遍抽帧**：用一条 ffmpeg `select`/`fps` 滤镜输出全部目标，替代每 target 一个进程。 | 60 帧 = 60 次启动；4K 长 GOP 可能接近 300 s ingest 超时。须保留中点采样的时间契约与 ramp 测试。 |
| P2 | **contact sheet 分页**：60 帧一张约 1600×5647 px，`read_image` 缩放后文字难读；参考 `frames.py:35-41` 每 18 格分页。 | 先确认 `videoSheets` 的所有消费方（plan/review/media）能处理多个 sheet；老命名 `video-01.jpg` 保持兼容。 |
| P2 | **真实 PTS / `sourceTimeSeconds`**：当前 `timeSeconds` 是目标时间；VFR 下可能与实际 PTS 差一帧。 | 可用 ffprobe `-show_frames` 或 showinfo 记录 actual timestamp；补 VFR fixture；避免悄悄改掉现有 `timeSeconds` 的语义。 |
| P2 | **VFR 警告与 OpenCV 时间可信度**：保存 avg/r frame rate，差异大时标记 `variableFrameRate`；OpenCV 回退的 POS_MSEC seek 计时不可靠。 | 加 warning；强化 sequential fallback；需要新的 VFR fixture。 |
| P2 | **测量网格 / 带标尺 crop**：参考 `frames.py:44-65` 的 100 px 网格与坐标标签。 | 可在 ingest 里做可选、additive 的 `grid` 产物；先定义读取坐标的用法与 token 成本。 |
| P2 | **首尾帧覆盖**：中点采样天然不取 t=0 与最后一帧。 | 文档说明；如需片头/片尾证据可加 `includeEdges` 或显式 target。 |

## 3. `dsh-blender-studio` 能力评估：要借什么，不要借什么

### 3.1 它实际是什么

studio 是含 Workbench UI、项目全局库、8 模板 + 5 个 Pro Exemplar 大脚本、DSH_KIT 24 个 helper、Live Bridge addon、QC-3D 打分、14 种可重放 step 的工作台（`src/` 约 2 万行 TS，UI 约 1.46 万行，bridge 约 1800 行 Python；总约 4.4 万行）。它的工作流录制把事件存入 `project.json.workflowHistory`（上限 120），配方存在全局 `$DSH_HOME/.../workflows`（上限 40），回放逐 step 执行、支持 `dryRun` / `stopOnError` / 6 个 lookdev overrides，**没有事务或回滚**。

### 3.2 逐项判断

| 能力 | 我们现状 | 决定 | 最小形态 / 理由 |
| --- | --- | --- | --- |
| 3D 生产工作流录制 | 只有 per-run `summary.json` 与 latest 字段 | **采纳（P0，已落地）** | `project.json.timeline` 紧凑事件：id/seq/at/kind/ok/summary/runId/iteration/durationMs/data；只记 mutating 的 ingest / plan / build / render / compare / export；cap 200；不记录纯读 status/get/doctor。 |
| build 脚本可复现快照 | build.py 每轮覆盖，无哈希 | **采纳（P0，已落地）** | 每次 build 复制为 `runs/<runId>/build.py`；`latestBuild.scriptSha256`、`scriptSnapshot` 可对比；`status` 发现脚本变了给 stale warning。 |
| 跨工程一键回放 | 步骤顺序写在 skill，不是数据 | **暂缓（P2）** | 我们的 build.py 是对象特定的几何；`script_patch` / `lookdev_update` / `bridge_*` 跨工程不安全。先做 project-local 的**验收预设**，再说回放。 |
| 配方库 / save_from_history | 无 | **不建全局库；P1 做轻量 preset** | 全局 `$DSH_HOME` + proper-lockfile 违反“只写 project_dir”；可保存 `<project_dir>/review-preset.json`（固定 compare pairs、views、export），`dryRun` 只算计划不写文件。 |
| 验收 / QC-3D | plan 校验、compare、status checklist | **借规则，不借分数（P1）** | 在 inspect 里加保守的 audit warnings（空场景、无材质、可疑悬空、异常面数等），不要 0–100 分；`export` 维持 warning 不阻断。 |
| 4 视图 / clay / A-B / 多机位 | 已有 7 views + compare 并排图 | **不搬** | 已有足够；可后续补 clay 选项或 preset。 |
| 8 模板 + 5 exemplar + DSH_KIT | 1 个 desk-lamp 例子 + build-template | **不搬** | 生成器与我们的 reference-driven 架构不同；可能有品牌/商标问题；需要时就自建原创范例。 |
| Workbench UI / HTTP / 主题 / 导览 | 无 UI，host-only | **不采纳** | 与本地 DSH 版本和架构冲突；我们的价值在窄而可靠的四个工具。 |
| Live Bridge / addon / open_gui | 无，始终 headless | **不采纳** | 保持 standalone；需要交互时用可选 dsh-blender-plugin。 |
| PolyHaven 下载 / 更新检查 / 回收站 | 无网络客户端；project_dir 即工作区 | **不采纳** | 不增加网络依赖或全局状态。 |
| 并发锁 / revision | 无锁是已知缺口 | **P1** | `build.lock` O_EXCL + 过期回收，第二个 build 明确返回 `BUILD_BUSY`；不引入 proper-lockfile。 |
| 10 份脚本 checkpoint / restore | 已有 runs + 每次快照 | **暂缓** | 每次 build 的 `runs/<runId>/build.py` 已是可回看的 checkpoint；先不做自动清理与 UI。 |

### 3.3 本轮已落地：工程账本与可复现快照（0.3.0）

- `src/journal.js`：`appendTimelineEvent` / `recordTimelineEvent` / `recentTimeline` / `timelineEvents` / `buildScriptState` / `TIMELINE_MAX_EVENTS = 200`。`project.json` 的旧文件没有 timeline 也照常读取（`timelineEvents` 返回空）。
- `src/tools.js` 的 mutating 工具执行经 `withTimeline`：成功记 `ok:true` 及计数/引擎/查看数量；失败（包括抛出的校验错误）记 `ok:false` + 截断错误；timeline 写入失败绝不影响主操作。
- `src/blender.js` 的 build 在启动前把 `build.py` 复制到 `runs/<runId>/build.py` 并计算 SHA-256，结果与 `latestBuild` 包含 `scriptSha256`、`scriptSnapshot`；成功与失败均有快照。工具结果中的 `scriptSnapshot` 是绝对路径，`latestBuild.scriptSnapshot` 是项目相对路径。
- `review status` 新增 `timeline`（最近 10 条）、`state.timelineTotal`、`state.buildScript`（当前/最近成功 build 的 hash、changed）。若当前 build.py 与最近成功 build 的 hash 不同，warnings 会提示先 `action=build` 再 export。
- 不新增工具：仍是四个工具 + 一个 skill；没有全局文件或新增依赖。

### 3.4 P1 / P2 设计（尚未实施）

**P1 — 验收预设 + 结构化验收 + 构建锁**

1. **`review-preset.json`**（project-local，schemaVersion 1，name + steps）：仅允许 `compare`（pairs）、`render_views`（views/size/engine）和 `export`（basename）等确定性步骤；可用 `review` 的一个小 action 或 `compare` 的 preset 参数执行，支持 `dryRun`（只返回计划与缺失的前置条件，不写文件）与 `stopOnError`（默认 true）。不移植 script_patch / lookdev / bridge。
2. **`acceptance` / `audit`**：`status` 由 timeline 派生 `acceptance` 校验（最近 build 的 script hash 是否匹配、build 后是否 compare 过）。`ba_blender.py` 的 report 增加保守 audit 警告：空场景、未赋材质、明显悬空（先不做会误报的复杂规则）、异常三角形数、缺失贴图（已有）。**不生成分数**。
3. **`build.lock`**：`fs.open(path.join(projectDir, '.build.lock'), 'wx')` 写入 pid/时间；结束时删除；过期（如 > 2×timeout）才回收；并发第二个 build 返回清晰错误。补上 architecture 中已承认的并发缺口。

**P2 — 项目本地 recipe / 最小跨工程回放（只有在 P1 被真实使用后）**

- `schemaVersion:1` 的 recipe 文件，可复制到另一个项目；只包含确定性的 compare / render_views / export 步骤，可选 `build`；支持 dry-run、stopOnError、缺失前置条件报错。
- 不写全局 recipe 库，不做 `save_from_history`，不读取其他项目路径；不承诺事务/回滚。

## 4. 让建模更精致、逼真：外部研究后的优先级

调研日期 2026-12-18；以下来源均为该日快照，星标/README 自述未独立复现。可执行性优先于名气。

### 4.1 推荐顺序

> **0.3.3 已落地 P0 第三项 v1：** `lookdev: true` / `renderLookdev` 临时影棚（3 盏按尺寸缩放 area light、world、ground plane、EEVEE/AgX、渲染后全清理），以及导出后的 GLB 回读结构校验（`glbReadback` 进入 manifest/report/result）。**0.6.0 已落地：** PBR 取值表与 helper（`references/pbr-values.md`）、参考调色板取样、clay/wire QA 分轨、可选本地 HDRI lookdev、`qualityAudit`。
>
> **0.3.1 已落地 P0 第一项 v1：** 自动 border-background mask（border 需近均匀，容差 36，支持浅色棚拍渐变），碎片化时回退 border-seeded GrabCut（`grabcut-border-seeded`）、256×256 bbox 归一化、IoU / boundaryMeanPx / areaRatio / aspectDelta 与三色 overlay；mask 不可用时明确 `available:false`。**0.6.0：** 支持显式 `referenceMask`/`renderMask`（`explicit-mask`/`mixed`）。同机位比较仍不声称——`refcam` 是显式估计相机，不是标定解；阈值仍不做硬门槛。

| 优先级 | 建议 | 我们缺什么 | 最小可实现版本 | 外部依据（许可） |
| --- | --- | --- | --- | --- |
| P0 | **轮廓对比（silhouette）** | compare 只有 5 个整图统计，看不到“哪里缺/哪里多” | 用 alpha/mask 或纯色背景估计前景；输出 bbox 归一化 IoU、轮廓距离、面积/长宽比，以及灰/绿/粉的 missing/extra overlay；明确标 `bbox-normalized`，不称 accuracy；先 warning，不设硬阈值。 | [image-to-sculpt checking.md](https://github.com/gokayfem/image-to-sculpt/blob/main/skills/image-to-sculpt/references/checking.md)（MIT，方法论）；EL4CTEO review_shots（MIT）。 |
| P0 | **Mesh QA 门** | build stats 无拓扑/法线/材质完整性 | bmesh 只读统计算出：non-manifold / boundary / 退化面 / 法线 / 负缩放 / 空材质槽 / 贴图丢失；与 plan 的尺寸做弱对账；导出后可选 GLB 回读校验。只出 warnings，不改几何。 | [EL4CTEO blender-skills](https://github.com/EL4CTEO/blender-skills)（MIT）的 QA / check_export 规则。 |
| P0 | **Lookdev 预设** | 当前 EEVEE 临时灯光是暗蓝灰 world + 3 sun，偏 QA，不是 beauty | 可选 `lookdev` 模式：按主体 bbox 半径缩放的三点 area light、AgX、中性背景/接影；在 build-template 加 helper 与 PBR 取值表；QA（workbench/clay）与 beauty 分轨。 | [EL4CTEO blender-pbr-materials / lighting-lookdev](https://github.com/EL4CTEO/blender-skills)（MIT）；Poly Haven CC0（不默认联网）。 |
| P1 | **迭代协议** | 缺缺陷台账 / 独立 critic / 停止标准 | `review-checklist` 增加 P0–P3 分级与“每条缺陷带图/视图/证据”；可加 `reviews/iterations.json` 台账；连续 2 轮无 P0/P1 变化即停；critic 只看 reference + render + rubric。 | [dream-loop](https://github.com/achimala/dream-loop)（MIT）的独立 critic 思路；image-to-sculpt 的 held-out 思路。 |
| P1 | **参考相机块** | 自动取景正交、非同机位，像素比较受限 | plan 加可选 `camera`（focal、pos、look_at、confidence），新增 `refcam` 透视 view；无 camera 时回退现有 bbox-normalized；EXIF 焦距只作 estimated 初值。 | 外部：fSpy（GPL-3.0，仅链接）、COLMAP（许可需核）、GeoCalib（Apache-2.0）、VGGT（许可需核）、Depth Anything 3（Apache-2.0）。 |
| P1 | **参考调色板 / 材质取样** | 模型只能凭眼看 RGB | Pillow 从 detail crop 均匀区域中取中位 RGB；输出 sRGB → linear 转换与建议 base color/roughness；作为 plan 证据而非硬参数。 | 参考 image-to-sculpt 的 fitting / 颜色校准思路；自研实现。 |
| P2 | **可选 ML grader** | 无 SSIM/LPIPS/CLIP | 独立 optional 脚本，缺依赖则明确 skip；只作同一 pair 跨轮相对比较，不叫 fidelity、不设及格线。 | LPIPS（BSD-2-Clause）、CLIPScore（Apache-2.0）、DreamSim（MIT）、t2v_metrics（Apache-2.0）。 |
| P2 | **重建输入 / 相机求解** | 不做相机求解、SfM | 只作为外部参考源/粗形：COLMAP、VGGT、Depth Anything 3、TRELLIS（MIT）、Hunyuan3D-2（许可需核）；必须标记来源与 confidence。 | 见来源表；GPL 工具不拷代码。 |

### 4.2 关键外部链接（许可以仓库当日为准）

- [gokayfem/image-to-sculpt](https://github.com/gokayfem/image-to-sculpt)（MIT）：silhouette / outline / normals 的多栏验收图与“阈值只适用于已注册相机”的告诫。
- [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills)（MIT）：asset QA、PBR 取值表、照明、5.x API 差异（EEVEE id、Boolean MANIFOLD、auto smooth 移除等）。
- [achimala/dream-loop](https://github.com/achimala/dream-loop)（MIT）：独立 critic，不把渲染器的好看误当参考匹配。
- [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator)（Apache-2.0）：可选的导出验证器。
- [Poly Haven API](https://polyhaven.com/our-api)：CC0 资产；只作为用户手工放置本地 HDRI 的说明，插件不自动联网。
- 许可红线：mcp-for-blender、fSpy、PyMeshLab 等为 GPL，只读思路、不拷代码；VGGT/COLMAP/Hunyuan3D 的精确许可待核验。

### 4.3 对“自动化验收”的约束

- 所有新指标都是 **同一对图像、同一 iteration 间的相对诊断**；自动取景视图的 IoU 只能作 `bbox-normalized` 形状参考，不能叫准确率。
- 不输出 0–100 的虚假总分；用缺陷清单 + evidence 路径/图号。
- 任何依赖外部模型（LPIPS/CLIP/重建）都在默认路径之外，并明确 soft-fail。
- 不默认联网；不自动下载 HDRI / GLB / 贴图。

## 5. 版本路线图（建议）

| 版本 | 内容 | 状态 / 验收 |
| --- | --- | --- |
| **0.3.0（已完成）** | `videoSampleFps` / `video_sample_fps`；时序 ramp 测试；stream duration 优先、尾帧容错；运行期 auto 回退；时间/色彩/rotation 元数据与 HDR warning；project timeline；build.py 快照 + SHA-256；stale build.py warning；本计划。 | 已实施：Node 29 / Python 51，validate 128，E2E 通过；详见 `docs/verification.md`。 |
| **0.3.1（已完成）** | 轮廓对比 v1：自动 border-background 前景 mask、bbox-normalized IoU / 边界距离 / areaRatio / aspectDelta、`compare-NN-silhouette-NN.png`（灰重叠 / 绿 reference-only / 粉 render-only）、`silhouetteOverlays`/`silhouetteAvailablePairs`/`silhouetteNote`；review checklist 与 skill 更新。 | 已实施：新增 compare 测试与 fixture（可用/不可用 mask、颜色通道、命名）；无新依赖；既有 compare 字段与布局保持兼容；E2E 验证 per-pair `silhouette.available` 与 overlay 存在。 |
| **0.3.2（已完成）** | Mesh QA v1（bmesh 非破坏检查）：non-manifold / boundary / 退化面 / 松散顶点 / 非有限坐标 / 负缩放 / 空材质槽 / 闭合网格负体积；`meshAudit` 进入 build stats/warnings 与 status checklist；`planReconciliation` 弱对账（consistent/check/partial/unavailable）；修复 desk-lamp 示例 `base` 的重复 lathe 点导致的 128 个退化面。 | 已实施：baseline + 注入缺陷 fixture、JS 对账测试、E2E 均通过；desk-lamp Mesh QA clean。GLB 回读在 0.3.3 补上。 |
| **0.3.3（已完成 v1）** | Optional `lookdev` studio rig：按 half-diagonal 缩放的 3 盏 AREA 灯（逐视图按相机基向量摆位）、中性 world、接地平面、EEVEE + AgX；临时隐藏场景灯/换 world 并在渲染后清理，不写回 blend。导出的 GLB 回读：结构摘要进入 manifest/report/project，计数低于 build stats 时 warning。 | 已实施：Blender 测试 + E2E（3 灯/backdrop、EEVEE override、scene.blend 字节不变）+ `src/glb.js` 单测。PBR 取值表、clay/wire QA 分轨仍待做；默认 Workbench/EEVEE 行为未变。 |
| **0.4.0（已完成）** | 迭代协议 v1：P0–P3 rubric + `review action=ledger` → `reviews/iterations.json`（必须带 evidence、按 iteration 替换、P0/P1 停止建议）；`review-preset.json`（compare / render_views / export）与 `review action=preset`（dry_run/stopOnError）；`status.acceptance` 6 项确定性检查；`.build.lock` O_EXCL + stale reclaim；新增 ledger timeline kind。独立 critic 仅保留 checklist 规范，未单独做工具。 | 已实施：Node 50 / Python 56 单测、E2E 验证 dryRun 零写入与 round-trip、预设执行 3 步、acceptance 生命周期、ledger、`BUILD_BUSY`；见 `docs/verification.md`。 |
| **0.5.0（已完成）** | 可复制 `review-recipe.json`：`review action=recipe`，步骤 build / compare / render_views / export（可选 build）；同 preset 的 dryRun/stopOnError/前置检查；不读全局目录，复制 JSON 即导入。可选 `plan.camera`（position/look_at/focal/sensor/confidence/source）+ `refcam` 透视视角；EXIF 焦距仅可作 estimated 初值，不自动求解相机。E2E 验证跨项目同 recipe dry-run 一致、build step、camera 明确 source/confidence。 | 已实施：Node 54 / Python 58 单测、E2E（refcam 55 mm estimated、recipe 构建 iteration 2 并 compare/export）；文档更新。 |
| **0.6.0（已完成）** | 深度补全：单遍 ffmpeg + PTS/VFR + 分页 + 首尾帧 + 测量网格；PBR 表/调色板/clay-wire/qualityAudit/本地 HDRI；显式 mask；blind critic packet/record；relative-only grader（SSIM+LPS/CLIP soft-skip）；`plan.reconstruction` 出处与可选 glTF 验证脚本。 | 已实施：Node 79 / Python 105（含真实 Blender）测试、E2E（含 clay/wire、palette、critic、grader 深度步骤）全过；`docs/verification.md` 记录证据。 |
| **0.7.0（已完成）** | 可选外部 Sculta 后端（GPL-3.0-or-later，用户自装，不随包）：`action=sculta`、`scultaPath`/`scultaTimeoutSeconds`、doctor optional `sculta`、`sculta` timeline kind、`project.latestSculta`、`status.state.sculta`；`out` 子集 glb/png/svg（必须含 glb），strict 恒开；真实 GLB 回读门。 | 已实施：fake-CLI JS 单元测试 6 项 + 可选真实 CLI 2 项（无 SCULTA_PATH 跳过）；真实 160-triangle plate/flange smoke + strict exit-3 smoke；`docs/verification.md` 与 `docs/skill-integration-plan.md` W5 记录。 |
| **0.7.1（已完成）** | 0.7.0 评审修复：doctor probe cwd、取消抛 `signal.reason`、Windows npm shim 诊断、失败 `durationMs`、快照哈希/执行、发布回滚、`..` 文件名误拒、optional-smoke 校验、文档校正与测试补强。 | 已实施：Node 92 tests / 25 files（90 pass，2 可选 live skip；本地 live 2/2）；fake-CLI 8 项 + optional-sculta 3 项；`npm test` 与 E2E 见 verification。 |

## 6. 不采纳清单（避免过度工程）

- Workbench UI、HTTP 路由、主题/导览、GLB 编辑器；Live Bridge / addon / open_gui；PolyHaven 下载、更新检查、回收站。
- 8 模板 + 5 exemplar + DSH_KIT 24 helper；把 studio 的范本名/商标/截图带入。
- 全局 recipe 库、proper-lockfile、`save_from_history`、14 种 step 的完整 replay 引擎；`script_patch` / `lookdev_update` / `bridge_*` 跨工程回放。
- QC-3D 打分/等级、把 QC 当硬门禁、用自动取景视图声称同机位 IoU 是 accuracy。
- 默认引入 PyTorch / ML / GPU；默认联网或大模型下载。

## 7. 待用户确认的点（不阻塞 0.3.0）

1. ~~P1 的验收预设 / recipe 是挂在 `blender_anything_review` 的新 action，还是新开第五个工具？~~ 已按建议挂在 `review action=preset`（0.4.0），仍保持四个工具。
2. ~~Lookdev 是否以新 `engine: "cycles"` 或单独 `lookdev` 模式提供？~~ 已决定不新增 Cycles：保持 EEVEE lookdev；0.6.0 补了可选本地 HDRI（仍为 look check，不是证据）。
3. ~~参考相机 `camera` 块是否值得进入 plan schema？~~ 已在 0.5.0 以可选 `plan.camera` 引入，带必填 `source`/`confidence`，仍是显式估计而非相机求解；`refcam` 只作取景辅助，不声称同机位准确率。
