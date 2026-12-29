# 导出与回读：交付物、证据与核对

本文面向 production 阶段，说明 `blender_anything_run {action: "export"}` 前后要检查什么、交付物里有什么、`glbReadback` 能证明什么/不能证明什么，以及常见警告的处理。合同、证据锁和工具参数的权威说明见 core 技能的 `references/tool-reference.md` 与 `docs/usage.md`；本文侧重交付操作。

## 1. 导出前置：先让状态自洽

执行导出前，按顺序确认：

1. **最新构建匹配脚本**：`review action=status` 的 `state.buildScript.changed` 不为 true；若改过 `build.py`/`buildInputs`，先重新 build；
2. **网格与场景健康**：`stats.meshAudit.ok` 为 true；`qualityAudit` 警告已处理或明确接受；临时对象、未使用材质、无引用数据不会误入交付；
3. **最终视觉检查完成**：最后一轮改动后已渲染并 compare；ledger 记录当前轮，P0/P1 已修或已明确接受；需要 critic 时已记录且绑定当前 review；
4. **证据当前**：证据锁未过期；若声明 `plan.contract`，`review action=status` 中 `contract.ok` 与 `readyForExport` 为真；
5. **交付命名**：`basename` 可选（不带扩展名）；省略时 slug 由标题/项目目录生成。

`export` 会先评估合同（若有），**在创建 `deliverables/`、解析 Blender 路径、启动 Blender 之前**完成门禁判断：

- **严格合同（默认 `acceptance: "strict"`）**：任一前置条件或必需检查失败 → 返回 `ok: false`、`code: "CONTRACT_NOT_MET"`、完整 `contract` 结果与 `errors`；**不写任何文件**，不会创建 `deliverables/`，不会覆盖已有 `.blend`/`.glb`/`manifest.json`/`REPORT.md`。修复后重试即可，无需清理半成品；
- **Advisory 合同**：失败项以 `Plan contract (advisory): ...` 写入 warnings，导出继续；manifest 与 REPORT 仍如实记录失败结果；`review status` 中 `contract.ok` 仍为 false，但 `contract` 清单项 ok、`readyForExport` 可为 true、summary 写 `plan contract not met (advisory)`；
- **无合同**：跳过合同门禁，仍可导出；缺少 plan 或 review 只是警告并记录在 manifest/report 中；已有的证据锁/engine/review 溯源仍会记录。

## 2. 导出产物

成功导出会在 `deliverables/` 下写入：

| 文件 | 内容 |
| --- | --- |
| `<slug>.blend` | 最终可编辑场景（由 build 保存的 `scene.blend` 复制/导出）；可能含自建灯光/相机/世界，但 GLB 不含 |
| `<slug>.glb` | 自包含 glTF 二进制；网格、可移植材质、可读取的图片纹理等；不含灯光/相机、不自动烘焙程序化节点 |
| `manifest.json` | 机器可读记录：`stats`、`scale`、`evidenceSummary`、`references`、`contract`（或 null）、`evidence`（锁路径/哈希/迭代/runId、precisionEngine、files、engineMeasure、engineChecks、review 的 pairRefs/对比报告等）、`glbReadback`、`warnings` 等 |
| `REPORT.md` | 人类可读交付报告：建模计划、证据锁与合同（检查、错误、覆盖、Not held）、场景统计、GLB 回读、参考输入说明、导出警告、限制 |

导出结果返回 `deliverables`（各路径）、`contract`（若有）、`evidenceLock` 与 `glbReadback`；`project.json` 记录最新交付信息。**不要手改这些文件**；需要修正就改 `build.py`/`plan`/输入，重建、重渲、重比、重新导出。

关于 `.blend` 与 GLB 的差异：GLB 是交换格式，不是 `.blend` 的完整克隆。程序化纹理、复杂节点、渲染器专属效果、灯光/相机、约束/驱动等不会原样进入 GLB；需要时走烘焙与可移植材质方案（见 `render-and-materials.md`），并在交付说明中写清。

## 3. `glbReadback` 字段与释读

导出完成后，插件自带一个无额外依赖的 GLB 结构回读，写入导出结果、manifest、`REPORT.md` 与 `project.deliverables`：

| 字段 | 含义 | 怎么用 |
| --- | --- | --- |
| `ok` | 是否成功解析 GLB 头、JSON/BIN 块与基础结构 | 失败不是硬导出失败，但必须当交付缺陷排查 |
| `error` | 失败原因（仅失败时） | 如 magic 错、JSON 无效、chunk 越界、文件过短 |
| `version` / `declaredLength` / `actualLength` | GLB 头版本（应为 2）、声明长度、实际字节数 | 不一致会有 warnings；`version !== 2` 视为异常 |
| `generator` / `assetVersion` | JSON `asset.generator`、`asset.version` | 确认导出器/资产版本；异常时查环境 |
| `sceneCount` / `defaultScene` | 场景数与默认场景索引 | 正常应 ≥ 1；0 会警告 |
| `nodeCount` / `meshCount` / `primitiveCount` | 节点、网格、图元（按材质拆分）数量 | 与 build 统计和预期对象对照；meshCount 低于 build 需查隐藏/未导出/求值问题 |
| `triangleCount` | mode 4（TRIANGLES）图元的三角形数（索引或顶点数 / 3 取整） | 明显低于 build 统计要查；这是近似计数，不是精度验证 |
| `materialCount` / `textureCount` / `imageCount` | 材质、纹理、图片数 | 预期有贴图却为 0 → 查程序化/烘焙/节点连接；材质数异常 → 查未使用材质/多槽拆分 |
| `accessorCount` / `bufferViewCount` / `binBytes` | accessor、bufferView 与二进制负载大小 | 关注异常大或异常小；文件体积与原图/网格规模不符时查烘焙分辨率或冗余数据 |
| `warnings` | 结构层警告（版本、长度、额外 JSON 块、尾部字节等） | 逐条读，不要只看 `ok` |

**它不是完整 glTF 2.0 验证器。** 它只确认容器基本结构、默认场景与粗略计数；不验证 accessor 越界/类型、法线/切线、UV、材质/扩展语义、图片编解码、动画/蒙皮、严格 schema 等。因此：

- `glbReadback.ok === true` 只说明“容器结构读得通”，不等于“所有查看器都能正确显示”；
- `warnings` 或回读失败是警告而不是导出硬失败；不要因为 `ok: true` 就跳过警告与目标查看器检查；
- 它不进入严格合同的必需检查；合同通过也不代表 GLB 外观符合参考。

## 4. 常见警告与排查

| 观察 | 可能原因 | 排查/修复 |
| --- | --- | --- |
| `GLB readback failed: missing glTF magic` / JSON 无效 / chunk 越界 | 导出未真正生成有效 GLB、文件被截断/并发写入、磁盘/权限问题 | 读导出日志 `logPath`；确认磁盘空间；重新导出；不要在导出过程中改交付目录 |
| `GLB header length ... differs` / `trailing byte(s)` | 文件被追加/截断、导出器/磁盘异常 | 重导出；检查是否有后处理脚本改写了 `.glb` |
| `version is X, expected 2` | 非 glTF 2.0 二进制或文件损坏 | 确认导出器/设置；不要交付无法在目标查看器打开的 GLB |
| `found no scene` / `found no meshes` | 场景无可见网格、对象未导出、过滤器/选择集/修改器求值问题 | 检查 build 场景中网格是否可见、已链接、命名与导出器设置；看 `stats` 是否正常 |
| `meshCount` / `triangleCount` 低于 build 统计 | 有对象未导出（隐藏/排除/非网格/空网格）、修改器求值差异、导出器限制、导出选项 | 检查 `stats` 与场景对象清单；确认没有把该导出的对象隐藏；看导出日志与 `export_apply` 等设置 |
| 预期有贴图但 `imageCount`/`textureCount` 为 0 | 用了程序化节点（不会自动烘焙）、图片未接入 Principled、路径不可读/缺失、贴图类型不被导出器支持 | 看 `warning`/日志；按 `render-and-materials.md` 的烘焙/图片路径处理；重新导出后复核 |
| `materialCount` 偏大/偏小 | 未使用材质、多槽拆分、材质未正确分配、节点图退化 | 清理材质槽并检查每个面的材质指派；对比 `stats.materialCount` 与预期 |
| `binBytes` 异常大 | 高分辨率贴图/未压缩数据/重复图片/烘焙过大 | 降低贴图分辨率、复用图片、清理未引用数据块；评估目标平台限制 |
| 导出结果有警告但 `ok: true` | 权威汇总在返回 `warnings` 与 `REPORT.md` | 逐条读，不要只转发 `ok`；未解释的警告写进交付说明 |

导出失败时先读返回的日志路径/日志尾部。严格合同失败与 GLB 回读警告是两回事：前者在写文件前阻断（`CONTRACT_NOT_MET`），后者是文件写出后的结构检查提示。

## 5. 可选校验与目标查看器检查

- **可选 Khronos 校验器**：`npm run optional:gltf -- <file.glb> [--json]` 会尝试使用外部 `gltf-validator`；未安装时软跳过（`available: false, skipped: true`，退出码 0），不是本插件的必需依赖或验收门。若环境装有它，可帮助发现 schema/accessor 级问题；使用 `--json` 可看错误/警告明细；
- **目标查看器**：在真实接收方使用的工具（Blender 重新导入、Three.js/ Babylon/引擎、系统 3D 预览、目标平台）中打开 `.glb`，检查几何、材质颜色、金属/粗糙度、透明、发光、法线与贴图；记录检查环境与结果；
- **差异对照**：如发现 GLB 与 `.blend`/lookdev 不同，先归类是程序化未烘焙、扩展材质不支持、灯光/相机不导出、透明/Alpha 排序还是贴图通道/色彩空间，再决定修管线还是在交付说明中明确限制；
- **不要伪造成片或验证**：没有装可选校验器就如实说“未运行外部 glTF 校验器”；没有在目标查看器看过就不要写“已通过所有查看器”。

## 6. 重新导出与版本纪律

- 任何被证据锁覆盖的文件变化（plan、参考、标定/量测、`build.py`、`buildInputs`、场景、渲染、审计回执）都会让旧证据过期；必须重建/重渲/重比，再导出；
- 每次导出会在交付报告/manifest 中记录当时证据；不要在导出后手改 `REPORT.md`/`manifest.json`/`.glb`/`.blend`；
- 若需保留旧版本交付，先复制整个 `deliverables/` 到项目外/版本目录再重新导出；不要在旧文件上拼接；
- 导出前确定 `basename`，避免同名交付互相覆盖；交付后核对 `manifest.json` 中记录的文件/哈希/计数与当前目录一致；
- 如果只是改了非交付的说明或另存参考，不触发证据锁的改动无需重建；但只要影响被锁输入/构建/渲染/对比，就重新走完整链路。

## 7. 导出核对清单

- [ ] `review action=status`：脚本匹配、证据当前、`readyForExport`、合同（若有）通过；
- [ ] `run action=export` 返回 `ok: true`；严格合同失败时确认确实未写入/覆盖交付物；
- [ ] `deliverables/` 下 `.blend`、`.glb`、`manifest.json`、`REPORT.md` 均存在且为本次版本；
- [ ] `glbReadback.ok === true`，`version === 2`，`sceneCount ≥ 1`，`meshCount ≥ 1`；
- [ ] `meshCount`/`triangleCount`/`materialCount`/`imageCount`/`textureCount`/`binBytes` 与预期及 build 统计一致；差异有解释；
- [ ] `warnings`、`REPORT.md` 的限制与 `contract.notHeld` 已读并会写入最终说明；
- [ ] 需要时运行可选外部校验器并在目标查看器检查 GLB；未运行/未验证的项目如实声明；
- [ ] 不再手改交付物；若之后改动任何被锁文件，重新 build/render/compare/export。

