# 验收、合同与独立复核

改编自上游 `验收清单.md`、`multiview-calibration.md`（独立验收部分）与 core `review-checklist.md`。本文件回答：**做完之后凭什么说它成立**。所有命令改为本插件工具；`plan.contract` 是把可机械核查的要求固定下来的方式，但合同不是艺术质量分数。

## 0. 独立验收入口

- 只读重开工程/证据；不采信创作者结论；先判断目标、版本与姿态。主参考与成图按原比例并排看；其他姿态照片只提供可见结构证据，不能自动变成新增开闭/动画/打印/导出要求。
- 独立验收即使没有制作方过程记录，也从原图与当前存盘独立建立主形检查表；不补造历史 S0–S6，但不跳过本次 S7 实测。
- 同一对物件有多个接口时按位置逐个列出：用 `contact_lines` 在各接口测正面与偏置线，另用剖面或实体相交复核；刚性接触、设计留隙、软压缩分开判读。一个位置的近接触/一个测点负间距/一组均值不能代表整个装配。
- 按任务范围检查分件、开口、材质、打印/动画要求；不把未要求的工艺/格式记成缺陷，也不因未要求就宣称已通过。
- 证据不足就写 `unresolved`，不在证据不足时二选一硬判；工具 `degraded`/`skipped`/`unavailable`/空结果与不可见项都不是通过。

## 1. 数值门（脚本跑，不靠印象）

先从 `engine action=catalog` / `help` 确认当前可用的 family/op、mode 与签名；scene 类需要已有 `scene.blend`。下列门大部分是只读审计；在 engine 里调用会写回执。要进入交付门：build 阶段写进 `plan.contract.engineChecks`（仅 catalog 标记 `contract: true` 的 op）；依赖参考/渲染对的 `visualreport_report` 用 `stage:"review"` + 1 起始 `pair`，由 `review action=compare` 运行并绑定当前评审。

| 验什么 | engine 调用（省略 `blender_anything_engine` 前缀） | 通过判据与口径 |
| --- | --- | --- |
| 单件网格健康 | `action:'call', family:'audit', op:'audit_mesh', args:{objects:[...], self_intersect:true, summary_only:true}` | 读 `state`/`verdict` 三态为 `pass`；boundary/nonmanifold/degenerate/loose/自交等无阻断项；法线按逐壳壳状态（`normals_state`/`normals_shells`）看，不只看聚合 signed_volume；`degraded` 不算通过 |
| 全场景最脏 | `audit_scene`（`self_intersect:true` 才查自交，`top_k`/`summary_only`） | `state` 为 `pass`；不传 `self_intersect:true` 可能只给 `degraded`，那不算通过；读 worst 对象与 reason |
| 网格/连通 ship gate | `audit_gate` | 三态；依赖没跑/被跳过 → `degraded`/`skipped`，不是 pass |
| 装配连通（浮块/微缝） | `audit_connectivity` | 读 `gate.state`/`gate.verdict` 与 floaters；`degraded` 不等于通过；贴而未焊天然可能多分量，不拿“分量数=1”当唯一判据 |
| 三角级重叠/干涉 | `audit_overlap` / `audit_interference` | 干涉：`volume_mm3≈0` 且 `verdict='refuted'` 才支持无体积干涉；`unresolved`/`analyzed:false` 不是通过；贴合可能报 pair/unresolved，设计接触要白名单化并另核；overlap 定位相交面/覆盖 |
| 逐对净空 | `clear_check`（显式 pairs、min_mm、allow_overlap） | 按 pairs 逐项读 `gap_mm`/`interpenetrating`；缺项/空值/超出范围记未核；设计接触显式允许 |
| 装配扫描/门 | `asm_scan` / `asm_gate` | 读 clash/contained/float/unresolved 与 `verdict`；`asm_gate` 仅 `pass` 时 `export_allowed`；hidden/允许项是声明，不是消警 |
| 装配几何包络/间隙粗筛 | `audit_measure` | 世界 AABB 与逐轴 gap/overlap；`axis_overlap_mm` 是 AABB 粗筛，不代替表面/局部坐标测量；内置的自动 `audit_measure` 回执用于合同 `builtDimensions` |
| 两版形状漂移 | `audit_drift` | 对称 Chamfer 漂移，按约定阈值/版本比较；不是还原度分数 |
| 参考数字 | `reference/img_digest` → `img_probe`/`img_measure`/`img_calib`；`plan calibrate/measure` | `px/mm` 可复算；无标定不猜 mm；跨视互检换算成 mm；`inconsistent`/端点越界/未知标定要处理 |
| 轮廓拟合 | `fit/shapesolve_solve` | 读 best/逐视分数/敏感性；**必须换通路复核**，不能拿目标函数当验收；仅适用于正交/可匹配投影 |
| 同机位像不像 | `visual/visualreport_report`（同机位、同分辨率、同裁切；`qc_compare*` 诊断） | 读 `verdict` 三态、`top_defects`、漏出/多出区域与缺陷 crop；IoU 只是轮廓必要条件；画布不匹配先修；保留未配准结果 |
| 侧壁/口沿/投影 | helper `side_profile.py` | 按截面与参考投影量；`ambiguous_tangent` 等未决项保留；像素差不直接当真实尺寸误差 |
| 局部接触/落座/路径 | helper `contact_lines.py` / `plane_seat.py` / `joint_gaps.py` / `object_fit.py` | 按各自返回状态与未决字段判读；自动批准字段永不为 true |
| 交付后检查 | `blender_anything_run action=export` 后的 `glbReadback`；`manifest.json`/`REPORT.md` | 结构回读 `ok`、计数/警告；不替代完整 glTF 校验；合同明确说 GLB 交付不在严格预检内 |

**四条最容易读反的口径：**

1. **三态而非二态：** `pass` / `fail` / `degraded`（或 `unresolved`/`skipped`）。`degraded` 是没查完/判不出，必须补查，不能当通过也不能当失败。`ok=false`、`analyzed=false` 同理。
2. **法线看逐壳：** 聚合 signed_volume 可能被大正向壳掩盖分离小反向壳；`normals_state`/`normals_shells` 的 `unknown` 一律不给 pass。
3. **`audit_measure` 的 axis overlap 是 AABB 级：** 仅接口法线与世界轴一致且几何适用时粗筛；旋转接口在局部坐标/表面量；全内含浮块也可能三轴正重叠，须结合连通/干涉/剖面。
4. **未求值 vs 求值：** Mesh QA 与 helper/engine 场景审计尽量看最终求值网格；修改器未应用、视口/渲染栈不同、实例未展开都可能导致结论失真，必须核对或单列未核。

## 2. 反 Goodhart：换一条计算通路

同一件事**不许只用构建时那条通路复核**。判据：换通路后，如果构建逻辑本身有 bug，结论会翻转。

| 构建时通路 | 独立验收通路 |
| --- | --- |
| 直接使用 `obj.dimensions`（局部 bbox × scale，不含旋转） | 读世界 AABB（`audit_measure` 回执 / `builtDimensions`）与局部剖线/helper；注意旋转仍会影响 AABB，需结合局部截面 |
| 建模时用的站表/参数 | 读最终求值网格并按给定截面/射线量（`side_profile`/自定义 `nearest_shell`） |
| 拟合内环 score（`shapesolve_solve`） | 另一视图、独立测点/量测、剖面或不同审计 op |
| 构建脚本自检 | `review compare` + 独立 critic + engine 审计 + helper 报告；修前/修后同线复测 |
| “看起来像” | 数值（尺寸/间隙/连通/网格）+ 画面（同画布/同视角/灰模与分件）两条证据，缺一不可；合同未覆盖的维度写入 `notHeld` |

## 3. 还原度 vs 成品质量（分开判）

| 栏目 | 逐项复核 | 发现问题时 |
| --- | --- | --- |
| 证据可比性 | 参考、像素宽高、投影、裁切、每视标尺、姿态与版本；画布不一致先做等比比图副本（保留原图与变换）；掩膜/阈值不可靠时停用该指标 | 不用自动对齐后的高 IoU 冒充整机还原；无图按文字约束/接口/几何核对 |
| 还原度 | 主轮廓、比例、辨识点、负空间、材质分界与分缝；跨件查新增峰谷、缺层、错序；指定数量/朝向/开口/通孔属性单列 | 用另一角度/灰模/剖面定位最大连续区间、首命中与第二视角；平均分不能抵消错形 |
| 成品质量 | 灰模曲面、缝宽、厚度、承力连接、接触、材质物理尺度与视觉层次；按交付目标查可编辑性、打印/动画要求 | 看对应视图、补充斜视、局部剖面；标出终稿上复查过的部件；低模预览不是终稿证据 |
| 重点对象 | 回转件看剖面/开口；机壳看面板深度/切线；家具看落点/软硬接触；管架查分角间隙/鞍口；建筑看开间/窗洞；角色看骨点/关节 | 指明失败的约束与应返工层级；陌生品类按主轴、内腔、支承、表面逐项判断 |
| 未核实项 | 遮挡、推定深度、未测局部、仅静态验证的活动件、未覆盖视角、预算/工具不可用/`degraded` | 不得记通过；确认缺件应记失败，不能用不可见项代替 |

**记录格式（看图结论）：** 对每个影响辨识度的部位，先写实拍看得见什么，再写作品对应处实际是什么，说明差异位置、方向与影响；区分机位/光照/几何原因。相同方向的另一张裁图不能充当第二角度。主形或分件/开口明显不符即返工，局部正确不能抵消整件失败。

**输出建议（可适配用户格式）：**

```text
verdict: 还原度 <pass / fail / unresolved> · 成品质量 <pass / fail / unresolved>
evidence: <图号/部位、目标、实测、偏差方向、复核范围与独立通路>
failures: <确认缺陷、对应要求、未核实项；原始检查异常单列>
repro: <视图/画布/标尺、检查命令、可重现设置或输入、工具回执路径>
```

## 4. 合同验收（`plan.contract`）

合同在 plan 中声明并由 `plan action=save` 校验；`review action=status` 评估并显示 `contract`；严格合同在 `run action=export` 前再评估，不通过返回 `CONTRACT_NOT_MET` 且不写交付物；advisory 只告警且仍导出。advisory 未满足时 status 的 `contract.ok` 仍为 false，但 `contract` 清单项 ok（detail 以 `not met (advisory; export not blocked)` 开头）、`readyForExport` 可为 true、summary 写 `plan contract not met (advisory)`。

### 4.1 可要求的检查

`requiredChecks` 选 `dimensions` / `builtDimensions` / `meshAudit` / `review` / `critic` / `ledger` / `engine`；`evidenceCurrent` 始终隐式必需。支持字段：`version: 1`、`acceptance: 'strict'|'advisory'`、`toleranceMm`（0.01–1000，默认 2）、`builtDimensionsMode: 'auto'|'oriented'|'world'`（默认 auto：声明 `rotation_deg` 的 part 使用部件坐标系 OBB，其余世界 AABB；显式 oriented 必需本地测量；world 保持 0.8 行为）、`requiredParts`（默认 measured parts）、`requiredReferences`（最多 6 个当前 review 中出现的 reference id；`imageOverview` 别名与其 derived 路径均可）、`minComparePairs`（1–6，默认 1；含 critic 时至少 2）、`maxOpenP0P1`（默认 0）、`engineChecks: [{id, op, args?, stage?: 'build'|'review', pair?}]`。`requiredReferences`/`minComparePairs` 由 `review`、`critic` 与 review-stage engine 检查执行；声明（非空 references 或 `minComparePairs>1`）却没有任何这些检查时 `resolveContract` 发 warning（不拒绝）。`file`/`file_a`/`file_b`/`manifest` 为拒绝参数（递归检查，build 与 review 均适用）。

| 检查 | 关键依赖与失败原因（常见） |
| --- | --- |
| `evidenceCurrent` | 证据锁含 plan/reference/referenceFiles/calibrations/measurements/实际构建脚本/buildInputs/scene/buildReport/renderReport/renders/engineMeasure/engineChecks；任何被锁文件变化、缺失或过期都会失败。改 plan/measurement/buildInputs/脚本（含自定义脚本）后必须 rebuild；render 会刷新锁并使旧 review 失效；compare 绑定当前锁；共享运行时树变化同样使锁失效。 |
| `dimensions` | 需要 `references/measurements.json` 中 `part`+`dimension` 标记；每个 required part 的 `dimensions_m` 三轴都要有 measured（带 plane）值；偏差与组内 spread 均 ≤ `toleranceMm`；estimated 值不满足轴但计入 spread；缺标定/未知 part/重复 id/不完整标记都失败。 |
| `builtDimensions` | build 回执含 `audit_measure`（世界 AABB）与局部 `oriented` 测量；按 `builtDimensionsMode`：auto 对声明 `rotation_deg` 的 part 用部件坐标系 OBB，其余世界 AABB；oriented 必须成功取得 OBB；world 保留世界 AABB。OBB 旋转/对象映射不符（名称按原样精确匹配，不 trim；仅全空白被拒；省略/非法对象列表回退 `[part.id]`）、`rotation_deg` 非 3 个有限数、缺失/失败/单位无效、回执缺失/哈希不符/旧 build/场景变化/轴偏差超容差都失败。旧回执没有 `oriented` 槽位时 auto 回退世界 AABB 并明确告警。part-frame box 不是最小体积 OBB；`rotation_deg` 必须反映真实部件坐标系。 |
| `meshAudit` | 锁定 build 报告的 `stats.meshAudit.ok`、`topologyOk`、`checkedMeshObjects>0`；旧 build 或缺失报告失败。 |
| `review` | 最新 compare 必须属于当前证据锁/当前 build 轮次，pair 数与 `requiredReferences` 满足（`referenceIds` 含 `imageOverview` 别名与 derived 路径）；改渲染/对比图/锁后旧 review 失效。compare 图与报告被锁，不能手改。critic 与 review-stage engine 检查也执行同样的 pair/引用覆盖。 |
| `critic` | 最新盲评必须 `independent:true`、非空 `reviewSession`、health healthy（至少 1 个隐藏控制对且控制对无 P0/P1 指控）、无 P0/P1、包/verdict/provenance 与当前锁和 review 绑定、至少 2 组真实 pair 来自当前 review、控制对为同一图像副本；8 组真实 pair 会占满 packet（默认 0 控制对 + warning），严格合同应控制在 2–7 组真实 pair 让控制对入包。 |
| `ledger` | 最新 ledger 轮次必须**等于**当前 build（未来更大的轮次不再通过）；跨轮注册表开放 P0/P1 ≤ `maxOpenP0P1`；账本文件缺失/格式错/错轮失败；缺陷 id 持久且不复用；修复/接受通过已有 id 更新状态。 |
| `engine` | build 阶段 `engineChecks` 在 build 时自动执行（10 个只读 gate op；回执锁定到 build/runtime，参数摘要匹配、`execution=completed`、`verdict=pass`、场景哈希未变）。review 阶段（`stage:'review'`、`pair` 1–6，目前只允许 `visualreport_report`）在 compare 时执行，回执必须匹配当前审查报告/图/配对哈希、buildIteration、lock/report/sheet 哈希、pairKey、参数摘要与 runtime 摘要，且 `execution=completed`、`verdict=pass`；篡改回执会导致 engine 检查失败并阻断严格导出。build/review 参数都递归拒绝 `file`/`file_a`/`file_b`/`manifest`；review 阶段同样执行 pair/引用覆盖。 |

`notHeld`（合同自己声明的未覆盖项）通常包括：只强制 `requiredChecks` 与 `evidenceCurrent`；尺寸标定是 2D 平面直尺，不校正透视/畸变（可选 `reference.planar_pose` 仅单视图 `Z=0`、位姿需内参、不求解畸变/多视 SfM）；`builtDimensions` 对声明 `rotation_deg` 且拿到 oriented 测量的 part 使用声明部件坐标系下的盒子（auto/oriented），其余/旧回执用世界 AABB，不是最小体积 OBB；视觉/尺寸合同不代表未列出的材质/光照/艺术质量；critic 独立性是声明，无法强制；盲控制对只是程序性，不是密码学隐藏；GLB 回读是导出后检查；engine 检查只覆盖 build 阶段只读 op 与声明的 review 阶段视觉门，合同外的探索性 engine 调用不在锁内。**把这些限制写进最终报告，不要过度声称。**

### 4.1.1 团队交接与相机求解边界

- **交接：** `review action=handoff` 生成 `reviews/handoffs/handoff-NN.json` 与 `handoff-NN.md`，记录当前证据锁哈希、契约/验收、最新评审与 review engine 回执、critic、按 owner 分组的开放缺陷、带 SHA-256 的产物清单和下一步；这是时点快照，不会让过期证据重新有效，也不会代替状态与合同复核。
- **相机：** `reference.planar_pose` 只解单视图 Z=0 平面单应；只有给出焦距/内参才分解位姿，返回 `suggestedPlanCamera`（`estimated`，不自动写入 plan）。仅用 `focal_px` 时建议相机不含 `focal_length_mm`/`sensor_width_mm`，不能直接保存为 `plan.camera`：用 `focal_length_mm = focal_px * sensor_width_mm / image_width` 换算，或直接传毫米三件套。它不处理镜头畸变、skew、主点求解、多视图 SfM；平面存在正反两解，按正深度选择；plan.camera 不能表达 roll，以 `upWorld` 为准；`suggestedPlanCamera.*_m` 只在 world_points 以米为单位时与 plan 一致。`ba_camera.py` 的 note 也说明此限制。

### 4.2 盲评与缺陷账本

- **盲评包：** `review action=critic_prepare` 接受 1–8 个真实 pair，`controls` 0–2；默认在至少 2 组真实 pair 且总容量允许时加 1 个隐藏控制对（8 组真实 pair 时默认 0 并 warning；可显式 `controls:0` 确认）。包内只有字节复制的参考/渲染图、`brief.md` 与带 SHA-256 的 `manifest.json`；控制对映射只存在 `reviews/critic-provenance.json` 包外记录，包内不标记。给**独立评审者/新会话**，不要提供构建侧材料。
- **记录：** `critic_record` 需要 `packet` 与 `verdict`；`verdict` 可含 `reviewer`、`summary`、`independent`、`reviewSession`、`defects:[{priority, observation, evidence, area?, id?}]`。证据必须指向包内文件；构建侧引用（plan/build/ledger/iteration 等）会被拒。记录时重验哈希、文件集与 provenance；失败则拒收/保留旧记录。
- **健康度：** 至少一个隐藏控制对，且没有任何 P0/P1 缺陷引用控制对图像（真实与渲染是同一图像副本）→ `healthy`；P2/P3 误报为 minor warning，不影响 `ok`；没有控制对 → `health.status: "not-tested"`、`health.ok: false`（warning）。控制对是防误报的程序性措施，不证明评审者真的独立；严格合同把独立性写成必须声明。
- **账本：** `review action=ledger`（默认记当前 build 迭代）的缺陷字段：`priority`（P0–P3）、`observation`、`evidence`（字符串或非空数组），可选 `area`、`id`、`status`（`open`/`fixed`/`accepted`）、`part`、`owner`。新缺陷省略 `id`，由注册表分配永久 ID（`D-01`…，不复用）；更新必须给已有 `id` 且至少改一个字段；同轮 iteration 重录会替换该轮快照，注册表继续累计。`carry_forward:true` 把所有当前 open 缺陷复制进本轮快照；会计始终按注册表跨轮统计 `openAcrossP0P1`。`stop` 只是启发式：无开放 P0/P1 → `p0-p1-clear`；连续记录轮次无减少 → `no-p0-p1-progress`；否则 `continue`。账本不是质量分数。

## 5. 最终交付前逐项核对

- [ ] 原图/版本/姿态、尺度基础与哪些尺寸为 measured/estimated/guessed 写清楚；
- [ ] 主形/比例/数量/开口/负空间通过灰模与分件色复核；关键部位没有用贴图或反光掩盖缺形；
- [ ] `stats.meshAudit` 干净或问题已解释；`degraded`/未核项单列；
- [ ] 尺寸：`dimensions`/`builtDimensions`（若要求）满足；否则明说未验证；
- [ ] 装配：接触/间隙/落座/连通/禁交按范围检查；helper/engine 未决项有解释；
- [ ] 视觉：`review compare` 是最新且看过；同机位需求另做匹配或用视觉报告；`critic`（若要求）独立且健康；`ledger` 无开放 P0/P1 或已接受/停止；
- [ ] 合同：`review status` 的 `contract` 通过、`readyForExport`、无 stale build；`acceptance.ok` 仅代表流程；
- [ ] `run export` 成功、`glbReadback` 已读、`manifest.json`/`REPORT.md` 含计划、统计、警告与限制；重开 `.blend` 确认对象/单位/修改器；
- [ ] 最终回复包含交付路径、尺度依据与尺寸置信度、对比/迭代轮次、估计/猜测项、方法限制（2D 标尺；单视图平面位姿边界且非多视 SfM/畸变标定；未验证深度/视角；critic 声明等）。

## 6. 自查（跑偏信号）

- 只看了主入口/清单就下结论 → 补读适用方法并核对实际工程与回执；
- 在复述构建步骤而不是证据 → 删掉，只留证据行与偏差方向；
- 只有变更清单与同版主形依据齐全时才可只验差异；初次验收必须独立覆盖主要轮廓与结构接口；
- 想写“应该没问题” → 那是 `unresolved`，去补一条证据；
- 想通过调低阈值/排除目标件/隐藏对象来消警 → 停下，记录下来源与真实未决，不能把未核改写成通过。
