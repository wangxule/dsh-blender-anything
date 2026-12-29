---
name: blender-precision
description: 高精度参考图还原方法论：从参考分析、平面标定与量测、截面/放样/旋转体/曲面建模，到装配接触、间隙、连通性与尺寸验收，并映射到 blender_anything_engine、build.py 的 ba_precision/kit.api 与 blender_anything_review 合同。用于真实尺寸、多零件配合与严格验收的还原任务。
---

# Blender Precision：把参考图还原成可量、可装、可验收的模型

这是一套**精度方法技能**，配合 `blender-anything` 使用。`blender-anything` 负责主流程与证据纪律（ingest → plan → build → compare → export）；本技能补上高精度还原的方法与检查：参考分析与标定、截面/母线/放样/旋转体/曲面、装配接触与间隙、尺寸/连通性验收，以及如何把这些步骤落到本插件的五个工具上。

> 先读 `blender-anything` 的 SKILL.md 与 `references/tool-reference.md`。本技能不替代 core 的证据规则；两者冲突时，以当前插件工具的实际行为和 core 的交付纪律为准。

## 0. 边界与运行模型

- **headless、可复现、纯本地流水线。** 不依赖 GUI、Blender addon 或 Gateway，也没有实时交互会话、事务回滚或手动拖动材质。每次 `blender_anything_run action=build` 都从空场景执行 `build.py`；`build.py` 是唯一几何来源，`scene.blend` 由 runner 保存。
- **`build.py` 有参数、可重放、有快照。** 尺寸、站表、截线、灯位等放进脚本顶部或项目内 JSON（如 `params.json`，并在 `plan.buildInputs` 列出）；构建时锁定脚本与输入哈希。
- **不自动做多视相机求解、SfM、透视校正或分割。** `plan action=calibrate/measure` 是**二维图像平面直尺**；`img_rectify` 只对共面点成立；`reference.planar_pose` 仅提供受约束的单视图 `Z=0` 平面单应/位姿建议（estimated，需完整内参才有位姿，不自动写 `plan.camera`，仅 `focal_px` 时须先换算毫米字段）。跨深度误差按 `Δz/(D+Δz)` 增长，不是固定 ±5%。没有依据的深度、背面和内腔写 `estimated`/`guessed`，或保留 `unresolved`。
- **不编造 measured。** 只有同平面标定、可复算量测、双视图独立核对或用户给定实长的数据才可标 `measured`；工具的 `degraded`、`skipped`、`unavailable`、预算耗尽、遮挡或空结果都不是通过。
- 本技能随包 MIT 许可与上游来源见 [NOTICE.md](NOTICE.md) 和 [LICENSE](LICENSE)。

## 1. 工具与运行方式映射（先读这一节）

### 1.1 五个工具分别负责什么

| 工具 | 用途 | 关键约束 |
| --- | --- | --- |
| `blender_anything_ingest` | 参考图/视频入库、高清细节裁切、可选 100 px 测量网格 | 先做，后续 reference id 才可引用 |
| `blender_anything_plan` | `save`/`get` 计划；`calibrate`/`measure` 平面标定与量测；声明 `contract` | 标定/量测只写 `references/calibrations.json`、`measurements.json`，不改 `plan.json`；量测对用 `part`+`dimension` 标记后才进入合同尺寸检查 |
| `blender_anything_engine` | **只读**分析、规划、轮廓拟合、审计与视觉诊断；`action=catalog`/`help`/`call` | `call` 需要 `project_dir`；场景类 op 读取已有 `scene.blend` 且校验哈希；生成/修改几何、材质、绑定、导出都**不在**这里做 |
| `blender_anything_run` | `doctor`；`build` 跑 `build.py`；`render`；`export`；可选 `sculta` | 几何生成、修改、导出只在这里发生；严格 `plan.contract` 未满足时 `export` 返回 `CONTRACT_NOT_MET` 且不写交付物 |
| `blender_anything_review` | `compare`、`status`、`preset`、`recipe`、`ledger`、`palette`、`critic_prepare`、`critic_record`、`grade`、`handoff` | 视觉记录与事实核对；`plan.contract` 在 `status` 中评估并在严格导出时强制执行；`compare` 会执行 review 阶段 engineChecks；`handoff` 生成带哈希的交接快照；缺陷账本有跨轮注册表与稳定 ID |

### 1.2 哪些在 engine tool、哪些必须写进 `build.py`、哪些在 review/contract

| 阶段/动作 | 放在哪里 | 调用入口 |
| --- | --- | --- |
| 参考图摘要、探针、标定、像素→毫米、纠偏、注释、差分 | engine tool 或 plan | `blender_anything_engine` family=`reference`（`img_digest`/`img_scan`/`img_probe`/`img_measure`/`img_calib`/`img_crop`/`img_annotate`/`img_diff`/`img_rectify`/`planar_pose`）；或 `blender_anything_plan action=calibrate/measure` |
| 草稿评估、建模协议、站表/截面提取、车辆/人体规格 | engine tool | `blender_anything_engine` family=`planning`（`shape_draft`/`shape_plan`/`shape_sections`/`shape_draft_check`/`vehicle_spec`/`vehicle_package`/`vehicle_sections`/`human_spec`/`human_measure`/`face_ratios`） |
| 正交轮廓参数拟合 | engine tool | `blender_anything_engine` family=`fit`，op=`shapesolve_solve`；结果必须换通路（另一视图/剖面/实测）复核 |
| 网格、连通、重叠、干涉、装配、间隙、视觉报告 | engine tool（也可进合同 engineChecks） | family=`audit`（`audit_mesh`/`audit_scene`/`audit_duplicates`/`audit_connectivity`/`audit_gate`/`audit_drift`/`audit_measure`/`audit_overlap`/`audit_interference`）、`assembly`（`clear_check`/`asm_scan`/`asm_gate`）、`visual`（`visualreport_report`/`qc_*`） |
| 生成几何：旋转体、站表放样、特征线/分件、放样/扫掠/补片、曲面、布尔、白模、装配修改 | **必须写进 `build.py`** | `blender_anything_engine` 不提供生成；在 `build.py` 中 `from ba_precision import api`（或 `from dsh_blender_runtime.kernel import kit`）后调用运行时模块，再由 `blender_anything_run action=build` 执行 |
| 材质、渲染/灯光/相机、导出、交付门 | **必须写进 `build.py`**（导出统一走 `run action=export`） | 运行时模块如 `render.material`、`render.view`、`export.deliver`、`workflow.gate` 属于 build-only；最终交付用 `blender_anything_run {action: 'export'}` |
| 尺寸/间隙/接触专项 helper（`object_fit`、`joint_gaps`、`plane_seat`、`contact_lines`、`saddle_joint`、`side_profile`、`shape_bands`、`clay_edges`） | 在 `build.py` 中加载调用（只读或生成 helper） | 从本技能 `helpers/` 复制到项目（如 `helpers/`），在 `build.py` 里加载；见 [helpers/README.md](helpers/README.md) |
| 同机位渲染比较、调色取样、盲评、缺陷账本、相对指标、团队交接 | review tool | `blender_anything_review`：`compare`/`palette`/`critic_prepare`+`critic_record`/`grade`/`ledger`/`handoff` |
| 尺寸/装配/证据/合同验收与交付 | plan + review + run | `plan.contract` + `review action=status`（看 `contract`、`acceptance`、`readyForExport`）+ `run action=export`（严格合同阻止导出） |

### 1.3 上游能力到本插件的映射（不要在技能里找旧通道）

上游方法是按“交互式插件 + 6 个模型工具”写的；在本插件里一律按下面改写：

| 上游语境 | 在本插件里改成 |
| --- | --- |
| 运行算子/只读检查/参数拟合/量测（旧 `op` 通道） | `blender_anything_engine` `{action: 'catalog' | 'help' | 'call'}`。先 `catalog` 看可用 family/op，再 `help` 看签名、mode 与约束；`call` 需要 `project_dir`，写 `evidence/engine/call-NN-<op>.json` 回执 |
| 直接执行 `bpy` 片段写几何/改场景 | 写进 `<project>/build.py`：优先 `from ba_precision import api`，或 `from dsh_blender_runtime.kernel import kit`；生成后用 `blender_anything_run {action: 'build'}` |
| 看视口/实时截图/手工调材质/事务快照 | 不提供。用 `build` → `review action=compare`（+ `read_image`）；材质/灯光用 `render`/`lookdev`/`clay`/`wire` 迭代；以 `build.py` 和 `scene.blend` 为唯一可复现状态 |
| 采样/探针/轮廓拟合/装配诊断/视觉报告 | 分别映射到 engine 的 `reference`、`fit`、`audit`、`assembly`、`visual`；build 阶段只读检查写进 `plan.contract.engineChecks`（stage 省略或 `build`），在 build 时自动运行并锁定回执；依赖参考/渲染对的 `visualreport_report` 用 `stage:"review"` + `pair`，在 compare 时自动运行并绑定当前 review |
| 用硬门/交付门决定是否发布 | 用 `plan.contract`：`requiredChecks` 选 `dimensions`/`builtDimensions`/`meshAudit`/`review`/`critic`/`ledger`/`engine`；`review action=status` 查看逐项结果；严格合同在 `export` 阻断，advisory 只告警 |
| 上游随包 helper 脚本的导入 | helper 源码保留 `dsh_blender_runtime` imports；本插件已 vendored 该运行时（见根目录 `vendor/`）。加载方式见 [helpers/README.md](helpers/README.md) |
| 上游车辆/人体/曲面算子族 | 只使用本插件 `engine` catalog 中出现的只读 op，与 `vendor/python/dsh_blender_runtime` 中可用的生成/审计模块地址。不可用或未实现的 op 明确记录为限制，不要伪造调用 |

### 1.4 `build.py` 里的运行时入口

`scripts/ba_blender.py` 在执行 `build.py` 前会引导 vendored 运行时，并将其脚本目录与 `vendor/python` 加入 `sys.path`。因此 `build.py` 可以直接写：

```python
# 推荐：显式导入 ba_precision；它 boot 一次 runtime 并返回 kernel.kit
from ba_precision import api

shapegen = api('geometry.shapegen')
revolved = shapegen('revolve', {
    'name': 'Shade',
    'profile': [[40, 0], [40, 6], [54, 18], [54, 36], [42, 52]],  # [r_mm, z_mm]
    'segments': 64,
})
if not revolved.get('ok'):
    raise RuntimeError(revolved)

# 或者：ba_precision 已 boot 后，也可直接用 kit.api 同一模块
# from dsh_blender_runtime.kernel import kit
# surface = kit.api('geometry.surface')
```

- 运行时几何 API 的长度入参/回执一般是 **毫米**（内部按 `scene.unit_settings.scale_length` 折算；默认 1 单位 = 1 m）。`build.py` 的场景约定仍是米、+Z 向上、正面朝 −Y。
- `api(address)(op, args)` 返回解析后的 dict；先检查 `ok`，再检查 `verdict`（若存在）。`surface` 的 `validate` 返回 `pass`/`fail`/`degraded`，**`degraded` ≠ 通过**。
- 可用的 runtime 地址以 `engine action=catalog` 的 `buildOnly` 与 `vendor/python/dsh_blender_runtime` 为准；常见：`geometry.shapegen`（`plan`/`sections`/`loft`/`fit`/`regions`/`panels`/`revolve`/`draft`/`draft_check`）、`geometry.surface`（`loft`/`sweep`/`patch`/`tessellate`/`validate`/`export`）、`geometry.geo`、`geometry.mesh_fix`、`geometry.sweep`、`assembly.vehicle`、`assembly.human`、`assembly.assembly`、`render.material`。
- 不要在 `build.py` 里期待交互式“打开当前工程再量”：它总是从空场景开始；读取参考请用 ingest 产物/plan 参数，读取既有场景只读检查用 engine 的 scene op。
- 生成完成后调用 `blender_anything_run {action: 'build', project_dir}`：它保存 `scene.blend`，运行 Mesh QA、自动 `audit_measure` 与部件坐标系 OBB 测量（供 `builtDimensions` 的 `auto/oriented` 模式使用）、运行 build 阶段 `contract.engineChecks`，并渲染预览。`review action=compare` 再运行 review 阶段 `visualreport_report` 检查并绑定当前报告/图/锁。
- engine `action=call` 的示例：先 `{action: 'help', family: 'audit', op: 'audit_mesh'}` 查签名，再 `{action: 'call', project_dir, family: 'audit', op: 'audit_mesh', args: {...}}`。`args` 必须是对象；输入路径相对 `project_dir` 解析；输出路径参数（如 `out`/`out_dir`）由工具托管，不要自行传入；`file`/`file_a`/`file_b`/`manifest` 等文件选择参数会被递归拒绝。`call` 的文本会内联 Result JSON（6000 字符截断并提示回执），顶层 `help` 显示 usage、族计数、`denyArgs` 与 `buildOnly`；在没有 `project.json` 的目录上失败不会创建项目。
- **平面相机：** `reference.planar_pose` 用 ≥4 个 Z=0 世界点↔像素对应求单应；提供 `focal_px`（或焦距+传感器+图宽）与主点（或图宽高中心）时再分解 OpenCV 约定相机位姿，返回 `suggestedPlanCamera`（`confidence:"estimated"`，不自动写 `plan.json`）。仅用 `focal_px` 时建议相机不含 `focal_length_mm`/`sensor_width_mm`，不能直接保存为 `plan.camera`：用 `focal_length_mm = focal_px * sensor_width_mm / image_width` 换算，或直接传毫米三件套。它不处理畸变、多视图 SfM、主点求解；平面正反有歧义，按正深度选解。世界点用米时 `suggestedPlanCamera.*_m` 才与 plan 单位一致。

## 2. 参考分析、标定与证据（详版：[references/calibration.md](references/calibration.md)）

### 2.1 从参考到交付的 S0–S8

| 阶段 | 做什么 | 不通过就返工 |
| --- | --- | --- |
| S0 定性拆分 | 用 `engine call planning/shape_draft` + `shape_draft_check` 写清物件类别、体量、分件、形态与空间特征；只说量级/比例，不写假 mm | 说不出辨识点、漏掉独立活动件 |
| S1 标定与构图 | 先定主参考、视图与状态；逐视标定，`plan calibrate/measure` 或 engine `img_calib/measure` 量有效尺寸；用未参与拟合的留出尺寸/视角检查 | 混用不同版本/姿态、把透视当正交、误把阴影当实边 |
| S2 白模首检 | 从原图锁定主形，灰模 + 分件色核对轮廓、负空间、遮挡、跨件走势与层级；先看最差区间 | 新增峰谷、错层、缺口、穿壳；证据不足时暂停精修 |
| S3 局部形体 | 按形体选回转/截面/放样/扫掠/补片/硬表面/雕刻；校核拐点、截面、轴线、装配位置 | 外轮廓对上但内部特征、收放方向或连接方式不对 |
| S4 细部与表面 | 接缝、厚度、倒角、褶皱、装饰；再分材质、对纹理尺度与方向；用 `review compare`/`palette` 核对 | 靠贴图/反光掩盖缺失形体，换角度即露馅 |
| S5 网格健康 | 检查求值网格的自交、法线、退化面、非流形、材质槽；打印件另查闭合/壁厚 | 同面闪烁、镜像中缝、意外孔洞、倒角吃掉薄边 |
| S6 连接 | 按真实接口查支承、间隙、嵌接、连接件、活动范围；区分设计接触、可动间隙与真实穿插 | 支架浮空、暗处悬件、接缝宽度突变、极限姿态相撞 |
| S7 双重复核 | 原片对整件 → 分件/反面/最差接头；换通路复核关键尺寸与装配 | 局部明显失真、背侧被挡或漏面；不能用“正侧好看”或某个数字通过就放行 |
| S8 交付 | 保留可编辑主结构和规格；用 `status` + 严格合同 + `export`；重开核对单位、对象、修改器与目标格式 | 只剩渲染代理、临时切割体、丢外部资源、擅自合并活动件 |

### 2.2 标定纪律：先逐视，再谈共享

- **正交不推出三视共享同一 `px_per_mm`。** 三张图可以有不同分辨率/裁剪/出图比例却都严格正交。跨视互检要先换算成毫米再比，不能直接比 `px/mm`。
- 每视至少 3 个互异位置（覆盖两端与中部）才能检查线性；`plan action=calibrate` 支持同图同平面多条已知长度的一致性检查，适用于这类复核。
- 默认诊断阈值（可作为项目起点的筛查线，不是硬性标准）：视内残差 > 2% 说明该视非线性（透视、畸变或点取错）；同一真实尺寸跨视换算出的毫米值互差 > 3% 说明两视不相容；各视 `px/mm` 互差 > 1% 说明不共享出图尺度，不等于透视。
- **跨深度误差：** 对平行于成像面、深度由 D 变为 `D+Δz` 的等长线段，相对缩短约 `Δz/(D+Δz)`；例如 D = 8 m 时，Δz = 0.5 m 约 −5.88%，Δz = 1 m 约 −11.1%，Δz = 3 m 约 −27.3%。估不出 D、Δz 就记 `unresolved`，不要一律写“±5%”。
- **单应只校正取点平面。** 平面参考（图纸、标定板、贴平的贴纸）可放心用 `img_rectify`；立体物只有该平面上的点准确，离平面越远误差增长越快（实测 0.05 m 可折合约 52 mm、0.20 m 约 211 mm）。立体物尺寸靠逐视/多视标定，不是单应。
- **`plan calibrate` + `measure` 是首选轻量路径：** ingest 时加 `measurement_grid: true` → 用骨架/网格读原图像素坐标 → `plan calibrate` 给 `known`（同平面 1–8 条已知长度）与 `plane` → `measure` 给同平面像素对。只有带 `plane` 且非 `inconsistent` 才是 `measured`。量测对带 `part`+`dimension`（`x`/`y`/`z`）时，供 `plan.contract` 的 `dimensions` 检查；同一 part+dimension 的所有标记都计入 spread。
- **多视/多长度一致性**可用 engine `reference/img_calib`（逐视拟合 `px = cx + s·u` 与跨视共享尺寸检查）以及 `img_measure`；结果仍是 2D 标尺，不是相机求解。单个平面靶/图纸可用 `reference.planar_pose` 求单应和（有内参时的）位姿，但这不是多视图 SfM，也不校正镜头畸变。
- **轮廓反推**用 engine `fit/shapesolve_solve`（正交/近似正交、轮廓可分割时更可靠）；返回的最优参数只是拟合证据，必须用另一视图、独立剖面或实测尺寸复核，不能把目标函数分数当验收。
- 每轮只改一个有约束的变量或一组变量；改动前保存参数与最差局部，改动后用相同画布/机位/测线复测，另留一条不参与调形的旁线。

## 3. 形体选路与几何构建（详版：[references/geometry.md](references/geometry.md)）

| 部件特征 | 首选通路 | 在 build.py 中（runtime API） |
| --- | --- | --- |
| 轴对称：瓶、罐、灯罩、轮毂、喷口 | 母线绕轴旋转；**不要用放样** | `api('geometry.shapegen')('revolve', {profile: [[r_mm,z_mm],...], name, segments})` 或 `parts=[...]` 多体量 |
| 前视轮廓 + 左右对称 + 断面类型近似 | 站表 + 截面 + 放样/特征线 | `api('geometry.shapegen')('sections', ...)` 取站表 → `('loft', ...)`；或 `geometry.surface('loft', ...)` |
| 有弯度/不对称/精确控制截面（翼型、异形件、机匣） | 逐站显式闭合轮廓放样；特征线处拆片 | `api('geometry.surface')('loft', {sections:[{z_mm, points_mm}], closed, degree, continuity, tessellation})` |
| 恒定/渐变截面沿路径延伸：管、梁、裙边、线缆 | 扫掠 | `api('geometry.surface')('sweep', {profile_mm, rail_mm, orientation, twist_deg, scale, tessellation})` |
| 四边曲面过渡/局部补片 | 张量积 B-spline 面片 | `api('geometry.surface')('patch', {control_grid, degree_u, degree_v, tessellation})` |
| 硬表面盒体/开孔/倒角/阵列 | mesh/bmesh + 修改器（Bevel/Solidify/Array/Boolean/Subdivision） | 普通 `bpy`/`bmesh`；见 core `build-guide.md` |
| 有机体/雕刻 | 体块 + 连续曲面/局部塑形 | runtime `geometry.sculpt` 等；主形先定 |

**关键做法：** 先量后建；每站截面按实际弧长排点，特征线作为共享边界，最宽/收尖/转折/固定点处单独设站；`surface_loft` 按各站弦长重采样，索引不一定纵向对齐，特征线需拆片或改用显式站表。`closed` 只闭合并周向，纵向两端仍需端盖/回边。薄壁先画“材料真实占据的闭环”（外壁 → 口沿 → 内壁 → 内底），凹角/狭颈单独查内偏置与壁厚。内腔/凹槽用剖面或射线首命中确认，不能用黑色面片伪造。曲面 `validate` 的连续性/曲率/厚度是离散近似；`degraded` 或未跑成的检查不算通过。

## 4. 装配、接触与间隙（详版：[references/assembly.md](references/assembly.md)）

- **用求值后的最终几何。** `object_fit`/`joint_gaps`/`plane_seat`/`contact_lines`/engine 审计都对求值网格/世界毫米；先在 build.py 里把修改器栈、镜像、实例、渲染/视口差异处理干净并命名对象。
- **多件优先查装配：** `engine call assembly/clear_check` 查显式零件对的间隙/干涉；`asm_scan` 查间隙、接触、悬浮与关系；`asm_gate` 给出 `pass`/`fail`/`degraded` 与 `export_allowed`；`audit_connectivity`/`audit_gate` 查连通与浮块。任何 `degraded`/`skipped`/`unresolved` 都必须逐项解释，不能当通过。
- **分级检查：** ① 全局配对/连通；② 指定接口用有限测线/测带（`contact_lines`）测有符号轴向间隙与共同占据区间；③ 平面落座用 `plane_seat` 查最低点、支承面命中与有限支承带；④ 表面接近/分离用 `joint_gaps` 给上下界；⑤ 综合用 `object_fit` 的 opposites/paths/seats/clear。
- **接触 ≠ 相交；无交线 ≠ 贴合。** 设计接触需白名单化并查真实相向面；远端最近点、包围盒重叠、单个零距离顶点、整体最小距离都不能证明整面接触或稳定支承。多个安装点/支脚/分区要分别测；关键接口保留一条未参与调形的旁线。
- **管接鞍口**用 `helpers/saddle_joint.py` 生成共形外壁切口并 `add_piece` 建两个独立网格；只适用于两条相交直轴、支管更细、主管完整等条件，流体连通三通需另开孔。
- **可复现建议：** 在 `build.py` 末尾（保存前）运行所需只读 helper/审计，把结果 JSON 写到项目（例如 `fit_scan.json` / `joint_gaps.json`），失败或 `unresolved` 时非零退出或明确警告；同一组测线在修前/修后复用。

## 5. 验收、合同与视觉报告（详版：[references/acceptance.md](references/acceptance.md)）

### 5.1 合同 `plan.contract`（版本 1）

在 plan 中声明（省略即无合同；严格合同会阻断导出）：

```json
{
  "contract": {
    "version": 1,
    "acceptance": "strict",
    "requiredChecks": ["dimensions", "builtDimensions", "meshAudit", "review", "critic", "ledger", "engine"],
    "toleranceMm": 1.0,
    "requiredParts": ["base", "shade"],
    "requiredReferences": ["image-01", "image-02"],
    "minComparePairs": 2,
    "maxOpenP0P1": 0,
    "engineChecks": [{"id": "mesh", "op": "audit_mesh", "args": {"self_intersect": true, "summary_only": true}}]
  }
}
```

| 检查 | 通过条件（摘要） | 你需要做什么 |
| --- | --- | --- |
| `evidenceCurrent`（始终隐式必需） | 证据锁未过期：plan、reference、calibrations/measurements、build.py、buildInputs、scene、renders、审计回执等哈希一致 | 改动任一被锁文件后重建/重新渲染/重新对比；严格合同下旧 review/critic 立即失效 |
| `dimensions` | 每个必需 part 的 x/y/z 都有 `measured` 依据（标定带 `plane`）的带标签量测，偏差与 spread ≤ `toleranceMm` | `plan action=measure` 的 pair 带 `part` + `dimension`；`estimated` 可辅助但不能满足该轴 |
| `builtDimensions` | 由 build 自动运行的 `audit_measure` 回执，按 `part.objects`（缺省为 `[part.id]`）并集世界 AABB 与 `dimensions_m` 比较，±`toleranceMm` 内 | 正确命名对象并在 `parts[].objects` 映射；旋转会放大世界 AABB，斜放件需谨慎 |
| `meshAudit` | 锁定 build 报告的 `stats.meshAudit.ok`、`topologyOk` 且检查到网格 | 修非流形/退化/法线/材质槽/缺贴图，重建 |
| `review` | 最新对比绑定当前证据锁与当前渲染；pair 数 ≥ `minComparePairs`，包含 `requiredReferences` | build/render 后重新 `review compare`；不要改对比图或渲染文件 |
| `critic` | 最新盲评：`independent: true`、非空 `reviewSession`、至少 1 个隐藏控制对且控制对无 P0/P1 误报（health healthy）、无 P0/P1 缺陷、至少 2 组真实 pair 且与当前 review 匹配、包体校验通过 | `critic_prepare`（2–7 组真实 pair，默认 1 个隐藏控制）→ 给独立评审者；`critic_record` 传 `reviewer`、`independent: true`、`reviewSession`、`defects`；控制影像是与原图相同的副本，不得标注在包内 |
| `ledger` | 最新账本轮次 **等于** 当前 build 轮次；跨轮注册表开放 P0/P1 数 ≤ `maxOpenP0P1`（默认 0） | 每轮 `review ledger`（默认记当前 build 迭代）；修复用已有 id + `status: 'fixed'`；新缺陷省略 id；`carry_forward: true` 可把未关闭项带入本轮快照 |
| `engine` | build 阶段 `engineChecks` 在 build 时自动运行，回执锁定且 `execution=completed`、`verdict=pass`、场景哈希未变、参数摘要匹配；review 阶段（`stage:'review'` + 1 起始 `pair`）目前仅允许 `visualreport_report`，在 compare 时运行并绑定当前报告/图/配对哈希与锁 | 从 engine catalog 的 `contract: true` 只读 op 中选（如 `audit_mesh`/`audit_scene`/`audit_connectivity`/`audit_gate`/`audit_overlap`/`audit_interference`/`clear_check`/`asm_scan`/`asm_gate`）；保存 plan 后重新 build；review 检查需重新 compare。`manifest` 与 `file`/`file_a`/`file_b` 一样递归拒绝；`requiredReferences`/`minComparePairs` 由 review、critic 与 review-stage 检查共同执行（无执行者会发 warning） |

`acceptance: 'advisory'` 时失败只警告不阻断导出：`status` 中 `contract.ok` 仍为 false，但 `contract` 清单项为 ok（detail 以 `not met (advisory; export not blocked)` 开头），`readyForExport` 在 build/渲染存在时可为 true，summary 写 `plan contract not met (advisory)`；`strict`（默认）则 `export` 拒绝写交付物并返回 `CONTRACT_NOT_MET`，`readyForExport` 为 false。`review action=status` 返回 `contract`（逐项 `checks`、`errors`、`coverage`、`notHeld`）、`readyForExport` 与既有 `acceptance`（流程检查，非质量分；render-gallery compare 不计入 `reviewAfterBuild`，跨 build 迭代的最新 review 判 stale）。合同不声称覆盖未列出的维度：材质、光照、艺术质量、未声明的自交/干涉、声明部件坐标系 OBB 非最小体积、单视图平面位姿边界、GLB 交付完整性（`glbReadback` 仍是导出后检查）等都在 `notHeld` 中。

### 5.2 视觉报告与独立评审

- **同机位对比**：`review compare` 的自动预览是 auto-framed 正交视图，不是参考相机；`plan.camera`/`refcam` 只是显式估计（`reference.planar_pose` 的建议相机也是 estimated，需手动采用；仅 `focal_px` 时须先换算毫米字段）。`compare` 的轮廓叠图是 bbox 归一化诊断，不是同机位精度。真正需要同机位时先解决相机/画布匹配，再用 engine `visual/visualreport_report`（同分辨率、同裁切）或 `qc_compare*`，并保留原始未配准结果。
- **视觉证据和几何证据分开**：画面像不像不能替代尺寸/间隙/连通；几何数字也不能替代观感与材质检查。
- **盲评与反 Goodhart：** 构建用的通路不要拿来当唯一验收；至少换一条通路（另一视角、独立剖面、世界 AABB、独立测线、另一套审计 op）复核。每轮 `review ledger` 记录 `evidence` 与状态；`critic` 只记录声明，不能强制评审者真的独立；控制对只能程序性防误报，不是密码学隐藏。
- **最终检查：** `status` 的 `contract` 通过、`readyForExport`、无 stale build、`acceptance.ok`；检查导出后的 `glbReadback`；在 `REPORT.md`/最终回复中说明 measured/estimated/guessed、哪些视角/深度未验证、哪些检查为 `degraded`/`unresolved`。

## 6. 随技能 helper（用法见 [helpers/README.md](helpers/README.md)）

| 文件 | 作用 | 场景 |
| --- | --- | --- |
| `helpers/contact_lines.py` | 一对闭合实体在局部测线上的有符号间隙与共同占据长度 | Blender 内，只读求值几何 |
| `helpers/joint_gaps.py` | 装配表面接近/分离上下界、连通组与孤立组 | Blender 内，只读求值几何 |
| `helpers/plane_seat.py` | 刚体最低点相对有限平面支承的落座/侵入检查 | Blender 内，只读求值几何 |
| `helpers/object_fit.py` | 接触/相向面/贯通路径/支承带/禁交对的综合抽样审计 | Blender 内，只读求值几何 |
| `helpers/saddle_joint.py` | 生成共形外壁切口的圆管鞍口（两个独立网格） | Blender 内，新建对象 |
| `helpers/side_profile.py` | 从求值几何按轴截面量侧壁/口沿投影并与参考像素比较 | Blender 内，只读求值几何 |
| `helpers/shape_bands.py` | 比较同画幅轮廓/负空间在采样圈或线段上的缺失/多出区间 | 纯 Python/NumPy |
| `helpers/clay_edges.py` | 在已配准不透明灰模与对象 ID 上量化边缘/接缝可读性 | Blender 内，只读 |

这些 helper 是**诊断工具，不会自动批准装配或尺寸**。`automaticApproval: false`、`degraded`/`unknown`/预算耗尽、未覆盖区域都要原样保留。

## 7. 参考文件

- [references/workflow.md](references/workflow.md) — 参考分析、S0–S8、分件卡、误差映射、返工与可见性。
- [references/calibration.md](references/calibration.md) — 逐视标定公式与阈值、跨深度/单应边界、关键点复核、`plan calibrate/measure` 与 `img_calib` 用法。
- [references/geometry.md](references/geometry.md) — 截面/放样/旋转体/扫掠/补片、曲面算法、连续性与厚度、凹腔/开口、build.py 示例与失败诊断。
- [references/assembly.md](references/assembly.md) — 接触/间隙/落座/鞍口/重复结构/薄壳/可见性及 helper 用法。
- [references/acceptance.md](references/acceptance.md) — 独立验收、数值门口径、反 Goodhart、合同与视觉报告清单。
- [helpers/README.md](helpers/README.md) — helper 加载方式、签名与返回值要点。
- [NOTICE.md](NOTICE.md) / [LICENSE](LICENSE) — 上游 MIT 来源与本地修改说明。
