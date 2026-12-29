# Blender 5.3.1 & 开源方案扫描（2026-12-28）

范围：本仓库在 `D:\tool\Blender 5.3\blender.exe`（**Blender 5.3.1**，build `6dba84d904e6`，2026-12-08）上的兼容性核验，以及 2026-12-28 可检索到的开源 3D/Blender agent 方案的融合评估。机器人/代码仓库元数据来自 GitHub API；候选只读了 README/关键文档，**未克隆或运行它们的完整产品**，其阈值/benchmark 均为自述，不能当作本地复现。

> **后记（2026-12-29）：** 本文是 2026-12-28 的调研快照；其中“4 工具 + 1 skill”、尚未接入轮廓拟合/装配审计/视觉报告等定位描述已被 **0.8.0** 部分更新：插件现已内嵌 BSD-3 `dsh_blender_runtime`，通过 `blender_anything_engine` 暴露 38 个只读操作（含 `fit`/`audit`/`assembly`/`visual`），并新增 `blender-precision` 技能、`plan.contract`、证据锁、盲评控制对与跨轮账本。相机求解/共享运行时/受控基准仍属后续计划（v1.0）；完整 0.8.0 状态见 `README.md` 与 `CHANGELOG.md`。本文其余调查结论与原始计数保留为历史快照。
>
> **后记（2026-12-29，1.0.0 工作树）：** 上文 0.8.0 后记保留为历史；随后 v0.9 与 v1.0 合并交付为 **1.0.0**（不存在 0.9.0 发布）。与本文缺口相关的变化：① 相机求解不再是“完全不做”——新增内置单视图平面单应/位姿求解 `reference.planar_pose`（39 个只读 op 之一，`Z=0` 目标、完整内参才有位姿、无畸变/skew/主点求解，绝不写 `plan.camera`），但 **多视 SfM、真实镜头畸变标定与朝任意场景的相机轨迹仍未做**，外部 COLMAP 等仍是这些用途的路径；② 新增 `builtDimensionsMode` 部件坐标系 OBB、评审阶段 `visualreport_report` 契约门与回执绑定、`review action=handoff` 团队交接、`blender-craft` 与可选完整包 `blender-production`（`BLENDER_ANYTHING_SKILL_PACK=full`）、`BLENDER_ANYTHING_ENGINE_RUNTIME` 共享运行时，以及 `npm run benchmark` 已知真值基准；③ 受控跨 Blender 版本基准、两插件同题对比、真实照片相机精度基准仍未做；④ 实测 Node 205 tests / 39 files（203 pass、2 skip）、Python 129 tests OK（skipped=16，含 24 个相机位姿测试）、`PRECISION_E2E_PASS`（含评审阶段门、handoff、篡改评审回执阻断与共享运行时重跑）、`E2E PASS`、`BENCHMARK_PASS`、`npm run validate` 128 passed；⑤ 未发布 npm、未打 tag/提交 git、未更新外部目录 PR，最新公开发布仍是 0.7.1。完整现状见 `README.md`、`CHANGELOG.md`、`docs/verification.md` 的 1.0.0 addendum 与 `docs/v0.9-v1.0-plan.md`；本文调查结论与原始计数保留为历史快照。
>
> **后记（2026-12-29，1.0.0 审查修复后）：** 上述 1.0.0 后记保留为审查修复前的初始快照；最终 1.0.0 口径为 Node **227 tests / 41 files（225 pass、2 skip）**、Python **132 tests OK（skipped=16；24 相机 + 3 本地量测）**、`PRECISION_E2E_PASS`、`E2E PASS`、`BENCHMARK_PASS`（新增公开相机门禁：RMS ≤ 0.01 px、位置 ≤ 0.001 m、旋转 ≤ 0.001，失败非零退出；步骤计时已填充）、`npm run validate` 128 passed。vendor 摘要规范化后为 `sha256:b1f1023d47fdd4ec55d216e38e2d476c4f90f3e1b8a88180ea2f85e20fc2de26`（186 文件；旧 `e496…` 为历史排序值）；共享运行时 `license:null`、相对 env 按仓库根解析；`doctor` 检查 7 个脚本；`denyArgs` 含 `manifest`；`ledger` 要求最新轮次等于当前 build；advisory 契约失败时 status 清单项 ok/`readyForExport` 可为 true 但不阻断导出；`reference.planar_pose` 仅 `focal_px` 时建议相机不含毫米字段（换算或传毫米三件套）；OBB 精确匹配名称并要求有限 rotation。多视 SfM、真实镜头畸变标定、真实照片相机基准、跨 Blender 版本受控基准与两插件对比仍未做；未发布 npm、未打 tag/提交 git、未更新外部目录 PR，最新公开仍为 0.7.1。完整最终状态见 `docs/verification.md` 的 1.0.0 review-fixes addendum 与 `docs/v0.9-v1.0-plan.md`。

## 1. 结论

- **5.3.1 可直接用**：`doctor` 自动选择 5.3.1 且 `ok=true / warnings=[]`；29 个真实 Blender 测试全过；`npm test`（Node 92 / Python 105）与完整 E2E（build→compare→export→EEVEE→lookdev→preset→recipe→critic）通过；`npm run validate` 128 passed, 0 failed。
- **需要改的只有三处小地方**：`src/runtime.js` 的未测试版本告警规则（改为只认 5.2.x/5.3.x）、`tests/python/test_blender.py` 的默认寻找顺序（先 5.3 再 5.2）、`tests/e2e/run-e2e.mjs` 的 `startsWith('5.2')` 断言（改为 5.2/5.3）。其余是文档/locale/示例路径。`scripts/ba_blender.py`、tool schema、Sculta 集成与导出逻辑无需改动。
- **没有可以整体替换本插件的方案**：本插件特有的“证据化 plan → 可复现 build.py → 对比/盲评/ledger/recipe → 验收”链路，在新项目里仍少见。最值得做的是**吸收局部能力**，而不是并入另一个大框架。
- **融合优先级**：① 向 [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills) 学**导出后回读/重导入的语义验证**与 5.3 API migration 资料（MIT，最新且与 5.3 对齐）；② 把 [TiElixir/blender-anything](https://github.com/TiElixir/blender-anything) 的**相机求解/真实尺度**当可选上游（MIT；正好补本插件明确不做的 camera solve）；③ [jdilla1277/agentcad](https://github.com/jdilla1277/agentcad) + [build123d](https://github.com/gumyr/build123d) 作为 Apache-2.0 的 CAD 备选做小范围对比；④ [anomalyco/baku](https://github.com/anomalyco/baku) 的 warm daemon/回滚/隔离渲染只作架构参考（GPL，不拷代码）。

## 2. Blender 5.3.1 兼容性实测

| 项目 | 结果 |
| --- | --- |
| 安装 | `D:\tool\Blender 5.3\blender.exe`；`Blender 5.3.1`，build date 2026-12-08，hash `6dba84d904e6` |
| 自动发现 | 不给 `blenderPath` 时 `doctor.runtime.blenderPath` = 5.3 的 exe（`D:\tool` 里 5.3 / 5.2 都在，按目录版本数字取 5.3） |
| `doctor` | `ok=true`；`versions.blender=5.3.1`；`warnings=[]`；必需检查全通过。ffmpeg 不在 PATH → OpenCV 视频回退，正常。 |
| `BLENDER_PATH='D:\tool\Blender 5.3\blender.exe' npm test` | **Node 92 tests / 25 files：90 pass、2 skipped（缺 SCULTA_PATH 的 optional live tests）、0 fail；Python 105 tests：OK（skipped=16）**，80.363 s。29 个 real-Blender 测试实际执行并通过（不是 skip）。16 个 skip 是 ffmpeg/ffprobe 相关（本次未在 PATH）。 |
| `BLENDER_PATH=... npm run test:e2e` | **E2E PASS**：build 14 objects / 61,676 triangles / Mesh QA clean、EEVEE 预览、lookdev、preset、ledger、refcam、build lock、recipe、clay/wire、critic/grader 全部通过。 |
| `npm run validate` | **128 passed, 0 failed**。 |
| Principled defaults | 5.3.1 读回的 Base Color 0.8 / Metallic 0 / Roughness 0.5 / IOR 1.5 / Transmission Weight 0 / Emission Strength 0 / Coat Weight 0 / Coat Roughness 0.03 与 `pbr-values.md` 相同。 |

### 需要关注但本轮未改的 5.3 差异

官方/社区 5.3 migration 资料列出的变化包含：compositor 改为每场景 `scene.compositor_effects`（旧的 `scene.compositing_node_group` 被弃用）、glTF 导出的图片压缩参数改名、Windows/Linux 的 GPU 后端默认变为 Vulkan、Geometry Nodes 的 Import PLY 输出改为 Geometry（支持 native Gaussian splat/SPZ）等（参考 [EL4CTEO/blender-skills 的 api-changes-5x.md](https://github.com/EL4CTEO/blender-skills/blob/main/skills/blender-core/references/api-changes-5x.md)）。本插件只走 `build.py` 内用户代码；我们的默认/辅助路径没有用到会在 5.3.1 失败的那些 API。

未改的两个弃用点：`ba_blender.py` 在准备临时 world/material 时仍会设置 `use_nodes=True`（5.3.1 可用，测试无 warning）；未来若 Blender 移除它再处理。用户自己写的 `build.py` 如使用 4.x 已删除的 API，仍需按官方迁移；本插件的 5.3 支持不等于任意旧脚本都能跑。

## 3. 候选开源方案（2026-12-28 快照）

| 候选 | Stars | License | 今天的使用/借鉴价值 | 结论 |
| --- | ---: | --- | --- | --- |
| [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills) | 7,870 | MIT | 28 skills + 45 headless tools；明确支持 Blender 5.2 LTS 和 5.3；有 QA、camera framing、export pipeline、5.x API migration；自测含 re-import/motion 检查与 5.3.1 对照 | **P1 吸收清单**，不整包装 |
| [TiElixir/blender-anything](https://github.com/TiElixir/blender-anything) | 2,546 | MIT | 手机视频 → 相机求解、真实尺度、光照匹配、3D 扫描参照；连相机轨迹都能解；也是本插件最早的灵感来源 | **P2 可选上游**，补 camera solve，不做默认依赖 |
| [anomalyco/baku](https://github.com/anomalyco/baku) | 1,674 | **GPL-3.0-or-later** | agent-first headless Blender：warm daemon、受约束的 Psychoscript（JS 调用 bpy，而非任意 Python）、精确回滚/快照、GPU 隔离渲染 worker、会话 RPC | **架构参考**，GPL 不拷代码；现在不引入 |
| [EL4CTEO/rust-blender-mcp](https://github.com/EL4CTEO/rust-blender-mcp) | 1,788 | Apache-2.0 | 21 个 typed tool；batch 最多 200 个 all-or-nothing、一次 undo、场景 diff；guarded Python 策略；多机位/多 pass 渲染 | 借“事务+diff+可取消”契约；交互式 MCP 不是本插件替代 |
| [gokayfem/image-to-sculpt](https://github.com/gokayfem/image-to-sculpt) | 722 | MIT | 用 depth/normal/轮廓拟合 watertight 雕刻；用搜索配准生成的视图，留出 held-out 视图，不进拟合；per-view 指标与可重放 Blender 步骤；需 FAL API（约 $2/例） | 借**held-out 视图与配准筛选**到 review 规则；不引入付费依赖 |
| [arjun988/blender-skills](https://github.com/arjun988/blender-skills) | 9,946 | MIT | 95 个 MCP 驱动的 Blender skills，以文本工作流为主 | 不装：数量/重叠大、偏 prompt；不能替代有真实验证的 45-tool 套件 |
| [ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender) | 41,926 | GPL-3.0 | 最流行的 live Blender MCP（前名 blender-mcp） | GPL，只能做外部可选；本插件保持无 GUI MCP |
| [jdilla1277/agentcad](https://github.com/jdilla1277/agentcad) + [gumyr/build123d](https://github.com/gumyr/build123d) | 271 / 4,342 | Apache-2.0 | 用 build123d（可选 CadQuery）写 CAD 脚本 → STEP/STL/GLB/PNG/metrics/validation/diff；有 structured JSON CLI；build123d 更成熟 | **P2 值得做对比的 CAD 备选**（许可证比 Sculta 的 GPL 更友好） |
| [img2threejs/img2threejs](https://github.com/img2threejs/img2threejs) | 23,987 | Apache-2.0 | 图片 → 可编辑程序化 Three.js 代码；有 gates/materials/evidence 流程 | 不是本插件替代；对网页项目/未来 web 输出可另案研究 |
| [microsoft/TRELLIS.2](https://github.com/microsoft/TRELLIS.2) / [Tencent Hunyuan3D-2.1](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1) | 14,080 / 4,934 | MIT / NOASSERTION | 图像生成 3D 网格；GPU 重 | 黑盒候选生成，不是证据驱动核心；Hunyuan 许可未明确，不纳入 |
| [huggingface/meshgen](https://github.com/huggingface/meshgen) / [achimala/dream-loop](https://github.com/achimala/dream-loop) | 959 / 2,913 | MIT / MIT | 前者是较早的 Blender LLM addon；后者是 image 目标 + critic 循环 | 无新优势（critic/ledger 已有），不引入 |

注：Stars 为 GitHub API 的 2026-12-28 读数；候选 README 中的 benchmark 未独立复现。许可以当天仓库 LICENSE 文件/API 为准；NOASSERTION 不等于 MIT。

## 4. 建议吸收什么、怎么吸收

### P1 — 从 EL4CTEO/blender-skills 吸收“导出回读” (值最大、风险最低)

- **缺口**：我们的 `src/glb.js` 的 `readGlbReadback` 只检查容器头、JSON chunk、node/mesh/primitive/triangle 估计等结构；不重新导入几何，不比较 source 与 GLB 的表面/尺寸，也不检查材质是否保留。EL4CTEO 的 export pipeline 在**重新导入**后检查网格、UV、尺寸，示例有 `check_export --require-pass --frames 1-25 --track-vertices` 的逐帧烘焙/骨骼检查。
- **最小设计**：`review action=roundtrip` 或 `export` 后可选检查：使用全新后台 Blender 打开导出的 GLB → 记录重新导入的 object/mesh/triangle/material/bbox，与 `scene.blend` 的 build stats 对照；去掉 GLB 里允许的节点拆分差异后，给出 `ok|warn|fail` + 文件证据。动画可后置，先做静态。
- **为什么不照搬 45 工具**：它是另一套工具面，装了会和 4 个工具+一个 skill 抢上下文；只复用**方法/校验清单**（MIT，转载片段需保留版权与 LICENSE）。也可把其 `api-changes-5x.md` 作为 5.3 升级参考链接。
- **验收**：现有 desk-lamp GLB 的 roundtrip 结果应与 build stats 一致；故意改坏/裁掉材质的 GLB 能被发现；没装任何新依赖；`npm test` 的数不降。

### P2 — 把 TiElixir/blender-anything 的 camera solve 当可选上游

- 当前 README/SKILL 明写“不是相机求解器”；`plan.camera` 只是用户/模型估计的 `position_m/look_at/focal_length`。TiElixir 的 MIT 工具能从手机视频同时解相机轨迹和场景尺度，正好补这一最明显的能力缺口。
- **方式**：保持默认路径不变；为 `plan.reconstruction` 增加一条外部 camera-solve 来源记录，作为 `plan.camera` 的 evidence；或提供可选配套 workflow（不由插件自动下载/运行）。它在树/地形/水/镜面上表现差，不能作为通用默认。
- **先做**：用一个已许可的视频/场景做 spike，和现有 `refcam` 比较；只有测量误差和成本都合理时才加集成。

### P2 — 从 image-to-sculpt 借 held-out 评估；从 rust-blender-mcp 借事务契约

- `review` checklist 增加：**留出一张未被用于拟合的参考视图，只用于最后对比，并单独报告**；对于多张生成视图，先做视角配准/一致性筛选再当证据（*不要信任“ prompt 说它是 45°”*）。这不需要代码依赖。
- 任何 future batch 操作遵守“全成或全不成、返回 diff、可取消”，保留现在 `exec.signal` 与结构化错误契约。Baku 的 warm daemon 可等实测出现启动/迭代瓶颈再考虑；它目前是 GPL，只借思路。

### P2 — CAD 备选 spike：agentcad + build123d vs 已集成的 Sculta

- [agentcad](https://github.com/jdilla1277/agentcad)（Apache-2.0，`pip` 0.8.5）运行 build123d/CadQuery Python，输出 STEP + GLB + PNG + metrics/diff，全部结构化 JSON。许可证比 Sculta 的 GPL-3.0-or-later 更容易与 MIT 插件共存；CAD 生态更成熟。
- 当前只做对比：同一个支架/法兰图，比较参数化难度、STEP 层级、错误回滚、GPU/安装体积、LLM 编写体验与输出可验证性。未证明优于 Sculta 前，不改默认 Sculta 路径，也不再加第二个后端。

### 不建议现在做的

- 不装 EL4CTEO 的 28 个 skills、arjun988 的 95 个、MifBlender 的 759 个工具：上下文和维护负担与“4 工具 + 1 skill”定位不符。
- 不引入 TRELLIS.2/Hunyuan3D 等生成式网格作为默认：与“把不确定说清楚、可复现 build.py”的证据链不一致；可作为 optional 外部生成候选，不是核心。
- 不复制 GPL 项目（Baku、mcp-for-blender、sculta）的代码；不复制 Hunyuan3D（许可不明确）。
- 不为追赶 star 数重写。dsh-blender-anything 的价值在证据化流程、确定性验收与严格边界，这些仍是上述候选没有完整覆盖的。

## 5. 参考来源

- [Blender 5.3 release announcement (blender.org)](https://www.blender.org/press/blender-5-3-release/)；[Blender 5.3 release notes](https://developer.blender.org/docs/release_notes/5.3/)；[EL4CTEO api-changes-5x.md](https://github.com/EL4CTEO/blender-skills/blob/main/skills/blender-core/references/api-changes-5x.md)。
- 各候选仓库的 README（已保存工作区 `3d-skills-research/round2-2026-12-28/incoming/`）与 GitHub API 元数据。
