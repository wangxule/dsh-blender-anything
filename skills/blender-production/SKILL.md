---
name: blender-production
description: 可选完整包的生产交付技能：材质与贴图落地、灯光/相机/渲染设置、GLB 导出与回读核对、deliverables/manifest/REPORT 审阅、交付说明，以及 review handoff 与 ledger owner 团队交接。与 blender-anything、blender-precision、blender-craft 互补；默认不加载，设置 BLENDER_ANYTHING_SKILL_PACK=full 启用。
---

# Blender Production：把做好的模型稳定地交付出去

这是随可选完整包加载的**生产交付技能**，与 `blender-anything`（主流程与证据）、`blender-precision`（精度与验收）、`blender-craft`（造型与呈现手艺）互补。它关心的是：模型和外观基本确定之后，如何把材质/灯光/相机/渲染设置落到可复现的 `build.py`，如何导出并核对 GLB，如何写清交付说明，以及如何在团队中交接评审状态与缺陷责任。

> **启用方式**：本技能默认不在技能目录中；在宿主环境设置 `BLENDER_ANYTHING_SKILL_PACK=full`（支持逗号分隔，如 `full,other`）后重新加载插件技能，即可看到 `blender-production`。该环境变量只影响技能目录，不改变工具注册或项目行为。若你在当前会话看到了本技能，说明完整包已启用。

先读 `blender-anything` 的 SKILL.md。本技能不修改 core 的证据/合同规则；冲突时以当前插件实际行为与 core 为准。

## 0. 边界与运行模型

- **几何、材质、贴图节点、灯光、相机、世界、渲染设置都在 `build.py` 中定义**，由 `blender_anything_run` `{action: "build"}` 从空场景执行并保存 `scene.blend`；`build.py` 仍是唯一几何与场景来源。不要在 Blender 里手工修改后另存，也不要直接改渲染图或 `deliverables/`。
- **`blender_anything_engine` 只读**：用于参考分析、规划、拟合、审计与视觉报告，不创建几何/材质/灯光/相机，也不导出。
- **导出只走 `blender_anything_run` `{action: "export"}`**：写 `deliverables/<slug>.blend`、`<slug>.glb`、`manifest.json`、`REPORT.md`。若 `plan.contract` 为严格模式且未满足，`export` 返回 `CONTRACT_NOT_MET` 且**不写任何交付物**；advisory 合同只告警并把失败结果如实写进交付物。
- **GLB 的能力边界**：导出包含网格与可移植材质/图片纹理；**不导出灯光与相机**；**不会自动烘焙程序化节点**；复杂着色节点、渲染器专属效果与 Blender 特有的场景设置不保证随 GLB 迁移。`glbReadback` 是 GLB 容器的结构回读，不是完整 glTF 2.0 验证器。
- **没有交互式/实时面板**：插件工具不提供任意最终相机、灯光列表、采样/分辨率/曝光面板；EEVEE/lookdev 预览使用固定的 AgX / Medium High Contrast / 曝光 0 / 32 TAA / 方形 8-bit PNG 设置，Workbench 预览忽略场景灯光与节点材质。需要额外 hero 渲染或特殊输出设置时，把它作为项目内独立、可复现的管线，并明确区分于插件 QA/lookdev 图。
- **团队交接是快照，不是魔法同步**：`review action=handoff` 记录当前状态、哈希、未决缺陷与验证命令；它不改动 plan、证据锁、渲染或交付物，也不声称证据超出已记录哈希的新鲜度。
- **测试版本**：Blender 5.2.1 LTS / 5.3.1。

## 1. 从 craft 转入 production：先满足入口条件

生产交付不是“形状还没定就先做导出”的捷径。满足下面条件再进入 production pass，可避免反复重做导出与报告：

1. **造型与主要外观已收敛**：ledger 无未处理的 P0/P1（或已明确接受并记录）；主轮廓、比例、分件、主要材质类别已稳定；
2. **网格健康**：`stats.meshAudit.ok` 为真（设计开口/边界已解释），`qualityAudit` 警告已处理或明确接受；
3. **命名与映射稳定**：主要对象、材质、集合命名可读；`plan.parts[].objects` 与 build 对象一致；关键尺寸/装配证据仍然当前；
4. **交付标准明确**：需要什么文件、GLB 是否必须保留贴图/某种观感、是否需要 hero 渲染、是否声明 `plan.contract`、谁验收/谁接手；
5. **没有悬空的证据**：`build.py` 与最新 build 匹配；`plan.buildInputs` 列全；最近的 `compare` 绑定当前锁与渲染。

如果以上不满足，先回到 craft/precision 的迭代，不要把问题带进导出与交接。

## 2. 材质与贴图：为交付而整理

- **优先可移植的 Principled 基本因子**：Base Color、Metallic、Roughness、IOR、Transmission、Emission、Alpha 等 glTF metallic-roughness 核心语义最稳；Coat/Sheen 等扩展与复杂节点在导出后可能丢失或简化，交付前必须在目标查看器确认。
- **区分 `.blend` 外观与 GLB 外观**：程序化噪声/渐变留在 `.blend` 里可以很好看，但不会自动进入 GLB。若 GLB 必须带纹理，走显式烘焙路径（UV → 烘焙为图片 → 接入材质 → 重新导出 → 目标查看器复核），并把烘焙脚本/步骤纳入可复现流程；插件不自动烘焙。
- **贴图规范**：仅项目内/用户提供的本地文件；Base Color/Emissive 用 sRGB，Roughness/Metallic/Normal/Occlusion 等数据贴图用 Non-Color；避免外链、缺失贴图、可读文字/未授权标志；在 `meshAudit` 中确认无缺失图片。
- **材质整理**：按真实材质/表面处理拆槽并命名；复用共享材质；清理未使用材质与重复节点；确认 Workbench 视口色与节点基色一致；大贴图注意项目体积与 GLB 二进制大小。
- **视觉一致性**：在 Workbench（形与配色）、EEVEE（材质与贴图）、lookdev（中性棚光反射）三种视图下都过一遍；金属/玻璃/清漆必须在有环境反射的条件下看，不能只在 Workbench 下判断。

更细的 glTF 可移植材质策略、贴图/烘焙路径与渲染设置见 [references/render-and-materials.md](references/render-and-materials.md)。

## 3. 灯光、相机与渲染设置：明确什么是“交付图”

- **插件预览**：`front/right/back/left/top/iso/iso_back` 是自动正交 QA 视图；`engine: "workbench"`（默认）只看形体与视口色，`engine: "eevee"` 才读场景材质/贴图/世界/灯光；`lookdev: true`（可加本地 `lookdev_hdri`）是临时 EEVEE 棚拍，渲染期间隐藏场景灯光/世界且不写回 `.blend`。
- **场景自有灯光/世界**：如果希望 EEVEE 预览与 `.blend` 打开后的观感一致，在 `build.py` 里建 WORLD/LIGHT 对象；EEVEE（`lookdev: false`）会读它们；`lookdev: true` 会临时隐藏它们。注意 GLB 不带灯光/相机。
- **相机**：插件只渲染固定 QA 视图，或在声明 `plan.camera` 时渲染 `refcam`（显式估计机位，非相机求解；`reference.planar_pose` 仅给单视图 `Z=0` 估计建议，不自动写 `plan.camera`，仅 `focal_px` 时须先换算毫米字段）。自建相机留在 `.blend`，不会被工具 QA 渲染采用；需要自定义机位成片时走项目内独立管线并明确标注。
- **固定渲染设置**：EEVEE 预览固定 AgX / Medium High Contrast / 曝光 0 / gamma 1 / 32 TAA / 方形 8-bit PNG；Workbench 使用 Standard；`size` 仅支持 256–2048 方形。不要在预览阶段试图通过场景色彩管理改观感，直接调灯光/材质/环境。
- **交付图分层**：在交付说明中区分 QA 图、clay/wire 诊断图、lookdev 看效果图与（如有）外部 hero 成片；不要把 lookdev 或 hero 图当作参考一致性或几何精度的证据。

灯光动机、相机与构图、build.py 灯光示例见 craft 的 `references/lighting-and-presentation.md`；生产侧的材质/渲染设置与可移植性细节见 [references/render-and-materials.md](references/render-and-materials.md)。

## 4. 导出与回读：不要只看 `ok: true`

导出前：

1. 运行 `review action=status`，检查 `state.buildScript.changed`、`readyForExport`、`contract`（若有）、`acceptance`、过期警告与 ledger stop advice；
2. 确认最后一轮改动后已 build/render/compare，且 `plan.json`、`build.py`、`buildInputs` 与证据锁一致；若合同为严格模式，先修到 `contract.ok`；
3. 需要选定交付文件名时传 `basename`（不带扩展名）；否则 slug 由标题/项目目录生成。

执行 `run action=export` 后，至少核对：

- `ok` 与（若声明合同）合同结果；严格模式失败时没有产生任何交付物，旧交付物也未被覆盖；
- `deliverables` 中的 `.blend`、`.glb`、`manifest.json`、`REPORT.md` 实际存在；
- `glbReadback.ok === true`、`glbReadback.version` 为 2、`sceneCount >= 1`、`meshCount >= 1`；
- `glbReadback` 的 `meshCount`/`triangleCount` 不明显低于 build 统计（若工具给出该警告，查隐藏对象、未导出数据、修改器求值或导出器限制）；
- `materialCount`/`textureCount`/`imageCount` 与预期一致（例如你预期 GLB 带贴图，但 `imageCount` 为 0 就要排查烘焙/节点连接）；
- `warnings` 与 `REPORT.md` 中的限制、Contract `notHeld`、未验证项；
- 结构回读通过不等于完整 glTF 校验：如有需要，可在未安装时软跳过的可选校验器 `npm run optional:gltf -- <file.glb>` 或目标查看器中实际导入检查。

之后再改动任何被锁文件/渲染/对比，都要重新 build/re-render/compare，并在需要交付时重新 `export`，让交付物、报告与证据锁属于同一版本。

导出字段、回读解释、常见警告与复查路径详见 [references/export-and-readback.md](references/export-and-readback.md)。

## 5. 团队交接：review handoff 与 ledger owner

### 5.1 用 `ledger` 的 `owner`/`part` 建立责任面

- 记录缺陷时就写清 `priority`、`observation`、`evidence`，并尽量填 `owner`（接手人/角色）与 `part`（部件/区域）；handoff 会按 owner 与优先级汇总未关闭缺陷，让接手人一眼知道“先看什么、归谁”。
- 缺陷 ID 跨轮持久（`D-01`…），修好/接受用已有 `id` + `status: "fixed"`/`"accepted"`；不要新建重复 ID，也不要手改 `reviews/iterations.json` 或注册表文件。
- 轮次快照与跨轮注册表是两回事：用 `carry_forward: true` 把当前未关闭项带入本轮快照，但计数始终看跨轮注册表；接手时以最新账本与 handoff 汇总为准。
- 分工建议按可验证的部件/责任面切分（如主体造型、材质与贴图、灯光与呈现、验收与合同），避免“所有人都负责=没人负责”；owner 是协作标记，不是自动通知系统。

### 5.2 生成交接快照 `review action=handoff`

在状态干净、证据当前时调用 `blender_anything_review` `{action: "handoff", project_dir}`：

- 写入编号快照 `reviews/handoffs/handoff-NN.json` 与同编号可读说明 `reviews/handoffs/handoff-NN.md`（`NN` 递增，如 `handoff-01`）；
- 快照内容：项目/版本、当前迭代与 build、证据锁路径/哈希/迭代/runId、`evidenceCurrent`、`acceptance` 与 `contract` 结果、最新 review/critic/review-engine 检查、按 owner 与优先级分组的未关闭缺陷（含 `unowned`）、关键产物与交付物路径/存在性/字节数/哈希（`plan`、`build.py`、`scene.blend`、证据锁、账本、对比图/报告、`deliverables` 等）、warnings、nextSteps 与 limits；它不包含独立的 `glbReadback` 字段，回读摘要在交接消息或交付说明中另行补充；
- 通过 `review` 工具调用会追加一条 `handoff` 时间线事件到 `project.json`；快照本身**不修改** plan、证据锁、渲染、交付物或 ledger；不声称超出已记录哈希的证据新鲜度；
- 返回 `handoffId`、`handoffPath`、`markdownPath`、`openDefects` 摘要与 warnings；若某个旧宿主版本尚未提供 `handoff` 动作，按 `references/handoff-and-team.md` 第 5 节的降级清单手工整理并在说明中注明是手工快照。

### 5.3 交接流程

1. **交班前**：确认状态一致（build 匹配脚本、证据未过期、最新 compare、ledger 已更新），导出已完成或明确说明不导出；
2. **生成 handoff**：写出 `handoff-NN.json` 与 `handoff-NN.md`，在消息中给出项目目录、快照路径、下一步优先级、已知阻塞；
3. **接班人验证**：先复核哈希/`review action=status`/合同与 ledger，而不是直接相信摘要；发现证据过期就重建、重渲、重比，再继续；
4. **继续工作**：用稳定缺陷 ID 追加进展，新的交接重新生成下一个编号快照；不要把旧快照当最新状态。

交接结构、owner 约定、恢复命令与交接消息模板详见 [references/handoff-and-team.md](references/handoff-and-team.md)。

## 6. 交付说明与最终答复

交付不是把文件一丢。`REPORT.md` 是自动生成的记录，你的最终答复要补上人的判断：

- **交付物**：项目目录，`deliverables/` 下的 `.blend`、`.glb`、`manifest.json`、`REPORT.md` 路径（以及额外的 hero 渲染/交接快照路径，如有）；
- **依据**：比例/尺寸依据与置信度（known/estimated/unknown），哪些是 measured，哪些是估计/猜测；若声明合同，给出结果与 `notHeld` 限制；
- **迭代**：做了几轮、比较了哪些视图/参考、最后一轮改了什么、ledger 是否有未关闭项/谁接手；
- **导出**：`glbReadback` 的版本与关键计数、GLB 与 `.blend` 的已知差异（程序化纹理、灯光/相机、扩展材质）、警告；
- **限制与未验证项**：看不到的背面/内部、未验证的材质/尺寸、方法不擅长的内容（透明/反射/植被/布料等）；不要把合同通过说成“美术质量已验收”；
- **复现方式**：`build.py` 是关键；改了哪一步需要重建/重渲/重比；需要什么环境变量（如完整技能包）；handoff 快照在哪。

## 7. 生产交付检查清单

- [ ] 造型与 P0/P1 已收敛，ledger 已更新，owner/part 已分配；
- [ ] 对象/材质/集合命名清楚，`plan.parts[].objects` 与 build 对齐，临时对象已清理；
- [ ] 材质为可交付状态：Principled 因子/图片贴图/程序化（明确 GLB 落差）；本地资源、色彩空间、无缺失贴图；
- [ ] 灯光/世界/相机在 `build.py` 中可复现；知道哪些图是 QA、lookdev 或外部成片；
- [ ] `review action=status` 无过期证据；`readyForExport` 与合同（若有）满足；最终版本已 compare；
- [ ] `run action=export` 成功；`glbReadback.ok`、关键计数、贴图数与警告已核对；`REPORT.md`/`manifest.json` 已读；
- [ ] 如有多人协作：已生成 `review action=handoff` 快照（或手工快照），接班人能按快照中的命令验证并恢复；
- [ ] 最终答复包含交付路径、依据与置信度、迭代、回读结果、限制与复现方式；
- [ ] 没有手改证据锁、渲染图、交付物或账本；没有夸大自动化、精度或审美保证。

## 原创声明与参考文件

- 本技能文本、参考文档与示例为 `dsh-blender-anything` 原创内容（MIT，见仓库根 `LICENSE`），没有复制上游 GPL 或未授权材料；详见 [NOTICE.md](NOTICE.md)。
- [references/render-and-materials.md](references/render-and-materials.md) — 生产级材质/贴图整理、glTF 可移植性、烘焙边界、灯光/相机/渲染设置与预览固定行为。
- [references/export-and-readback.md](references/export-and-readback.md) — 导出前置检查、交付物内容、`glbReadback` 字段与释读、常见警告、可选校验器与复查路径。
- [references/handoff-and-team.md](references/handoff-and-team.md) — `review action=handoff` 快照结构、ledger `owner`/`part` 分工、交接/接班流程、恢复命令与交接模板。

