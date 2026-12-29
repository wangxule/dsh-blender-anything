# 装配、接触与间隙

改编自上游 `实物建模实战.md`、`验收清单.md` 与 `参考图通用还原SOP.md` 的装配/可见性部分。调用改为本插件 engine 只读 op + `build.py` 中的 helper；所有检查都基于求值后的世界毫米几何，并明确保留未决项。

## 0. 共同前提

- **用最终求值几何。** 先完成修改器、变换、镜像与分件，再检查；视口/渲染修改器不一致、实例未展开、对象被隐藏、不可见类型等都要显式记录，不能默认排除。
- **世界坐标与毫米。** helper 返回的世界坐标、间隙、长度均为 mm（内部按 `1000 × scene.unit_settings.scale_length` 折算；build.py 用默认米制即可）。
- **名称稳定且唯一。** 对象名是 helper 与 engine 的接口；隐藏参考代理/摄影棚背景放进明确排除项，不能为了消告警排除实件。
- **先分清关系：** 设计贴合（接触/胶层/垫圈）、承插/焊接、滑动/转动间隙、非接触装饰、禁交（clear）分别设判据；不同安装位置、支脚、分区分别测。一个平均值、单个点或一组样本不能代表整件。
- **检查结果是观测，不是自动批准。** helper 通常带 `automaticApproval: False` 或 `scope` 字段；`unresolved`、`unknown`、`degraded`、预算耗尽、未覆盖区域不得判通过。

## 1. 先跑 engine 的装配与网格审计

在 `scene.blend` 已构建后（engine scene op 需要已有 `scene.blend`，且调用前后校验哈希），先 `action=help` 查签名，再 `action=call`：

| op | 家族 | 用途 | 读法与陷阱 |
| --- | --- | --- | --- |
| `clear_check` | assembly | 显式零件对的间隙/干涉检查（`pairs`、`min_mm`、`allow_overlap` 等以 help 为准） | 看每对 `gap_mm`/`interpenetrating` 与判定；设计接触要显式允许或另建检查，不能把 `pair_count>0` 当穿模开关 |
| `asm_scan` | assembly | 扫描装配间隙、接触、悬浮、关系（manifest/scope/spec/contract） | 看 `clash`/`contained`/`float`/`unresolved` 与 `verdict`；`hidden_ok` 是声明允许，不是穿模 |
| `asm_gate` | assembly | 装配门，返回 `pass`/`fail`/`degraded` 与 `export_allowed` | `degraded`/`skipped`/`failed` 逐项解释；只有 `pass` 才 `export_allowed` |
| `audit_connectivity` | audit | 连通岛、浮块、微缝；返回连通门 | 读 `gate.state`/`gate.verdict` 与 floaters；`degraded` ≠ 通过；贴而未焊天然可能是多分量，别把“分量数=1”当唯一判据 |
| `audit_gate` | audit | 网格/连通 ship gate | 三态；依赖项缺失/被跳过不是通过 |
| `audit_overlap` | audit | 零件对三角面相交覆盖 | 用于定位/确认穿插；接触/贴合可能仍报 pair，要结合设计关系判断；`unresolved` 不等于通过 |
| `audit_interference` | audit | 估算交集体积（Monte-Carlo 射线） | `volume_mm3≈0` 且 `refuted` 才支持无体积干涉；`unresolved`/`analyzed:false` 不是通过；贴合可能给 `unresolved` |
| `audit_measure` | audit | 世界 AABB、逐轴 gap/overlap、邻近关系 | `axis_overlap_mm` 只是逐轴 AABB 粗筛；旋转接口要在局部坐标/表面复核；全内含浮块也可能三轴重叠 |
| `audit_drift` | audit | 两网格对称 Chamfer 漂移 | 夹在形状对比/版本比较；不是还原度分数 |

合同 `engineChecks` 允许的 op 是 catalog 中标记 `contract: true` 的只读检查：`audit_mesh`、`audit_scene`、`audit_duplicates`、`audit_connectivity`、`audit_gate`、`audit_overlap`、`audit_interference`、`clear_check`、`asm_scan`、`asm_gate`（以实际 catalog 为准）。它们会在下一次 build 时自动运行、把回执写入证据锁；之后必须重新 build 或保持场景/参数不变。

示例：

```json
{ "action": "call", "project_dir": "D:/work/lamp", "family": "assembly", "op": "clear_check",
  "args": { "pairs": [{ "a": "Shade", "b": "ShadeHolder", "min_mm": 0.2 }] } }
```

`args` 必须以 `op=help` 返回的字段为准；不要传 `out`/`out_dir`/`file` 等文件/输出参数，回执与产物路径由工具托管。

## 2. 局部测线：`contact_lines.py`

同一对零件可能一端相切、另一端悬空、中段穿在一起；最短距离/接合图只帮你定位到零件。按受力方向，在每处预计相贴区域放测线，并留至少一条不参与调形的旁线。

```python
contact_lines(part, support, rows, *, half_mm, band_mm=None, budget=8000000)
```

`rows` 是 `(id, world_center_mm, direction)` 元组列表；`direction` 在该接口约定中从 A 指向 B。示例（上件 A 向下落到 B，接面 z=0 mm）：

```python
rows = [
    ('left',  (-16, 1, 0), (0, 0, -1)),
    ('right', ( 16, 1, 0), (0, 0, -1)),
    ('side',  ( 14,-2, 0), (0, 0, -1)),
]
report = contact_lines('A', 'B', rows, half_mm=2, band_mm=(-0.02, 0.02))
for row in report['rows']:
    print(row['id'], row['state'], row.get('gapMM'), row.get('overlapMM'), row.get('reason'))
```

读法：`gapMM` 是有符号轴向间隙（按方向约定；正/负与 band 含义要和建模方向一致），`overlapMM` 是窗口内两件共同占据长度；`state` 为 `measured`/`gap`/`below_band`/`sample_in_band`/`unknown`。负间距但无共同区间不一定穿模；边缘、切线、开口、叠层、未命中、数值不稳、超预算都留作未决，换线或分件后再量；接近阈值也要复核。离散测线不能证明完整接触面积、焊缝强度或稳定性。

## 3. 表面接近与连通：`joint_gaps.py`

用来回答“哪些面实际靠近/分离、哪些组在宽松条件下仍连不到起点”。它基于最终求值网格和世界毫米，返回证明的上下界。

```python
report = joint_gaps(roots=['Base'], required=[('Shade', 'ShadeHolder')],
                    exclude=['Backdrop'], max_gap_mm=0.1, search_mm=1.0)
print(report['disconnectedFromRoots'], report['requiredSurfaceGaps'])
print(report['unresolved'][:5], report['renderStackReview'])
```

- 先用包围盒/远距排除明显远离的配对；余下按三角面组，用投影区间给距离下界、真实表面点给上界。`search_mm` 控制精算范围，须大于 `max_gap_mm`；未找到上界时只报告已证实的下界，不把查找半径当实际间隙。
- `requiredSurfaceGaps` 只列出已证明表面距离超阈值的指定接口；`details` 里看 `lowerMM`、`upperMM`、`witness`。最近处可能在侧壁/装饰/另一端，要结合剖面和有限支承测线确认真正接触区。
- `groups` 按“仍可能接近”分组；预算不足、接近阈值、交叉都保留为可能相连；`disconnectedFromRoots` 是仍不能连到起点的组。未指定起点、实例未展开、求值不完整、渲染状态不同则此字段为空；每个对象只作为一个节点，合并的多件/多支脚要拆开复测。
- **内含/相交时表面也可能很近或相离**：`joint_gaps` 只查表面分离，不能排除内含；配合 `object_fit` 的 clear/相交/内埋探针与剖面。

## 4. 有限平面落座：`plane_seat.py`

斜放硬件绕底面中心旋转时中心高度不变，低侧边缘会切入台面。设支承面上一点 `o`、指向物件的单位法向 `n`，对参与面片的所有顶点 `v`（世界毫米）：

```text
h = min((v − o) · n)
```

例如半宽 10 mm 的方块绕底面中线倾斜 5°，低侧下降约 `10·sin(5°) ≈ 0.872 mm`；只量中心会漏掉。曲面、圆角、斜底用最终求值网格算。

```python
probe = plane_seat('Upper', 'Lower', (0, 0, 0), (0, 0, 1), half_mm=2.0, band_mm=(-0.01, 0.03))
print(probe['state'], probe['minimumPlaneGapMM'], probe['unresolved'])
```

- 再看最低点的垂足：以垂足为中心，在局部带内向真实支承件发射线；命中面应与所给平面同向且重合。低于平面且位于封闭支承体内部 → `vertex_inside_support`；开口、反向面、无法命中、超预算或近阈值 → `unresolved`。
- `state` 可能是 `extreme_in_band`、`above_tested_plane`、`vertex_inside_support`、`unresolved`；`offsetToPlaneMM` 只是平面方程试算量，不是“整体上移即可”的结论，也不证明接触面积、平衡或稳定性。
- 每个独立支脚、台阶、不同支承面分别检查；局部带与容差按设计间隙和有效厚度设，不能照抄示例。

## 5. 综合抽样：`object_fit.py`

```python
report = measure(
    exclude=['Backdrop'],
    opposites=[('Positive', 'Negative', (0, 0, 0), (1, 0, 0))],
    paths=[('open', (35, 0, 10), (35, 0, -10), None),
           ('cover', (0, 0, 10), (0, 0, -10), 'Upper')],
    seats=[('joint', 'Upper', 'Lower', (0, 0, 0), (0, 0, -1), 2, (-0.01, 0.03))],
    clear=[('Positive', 'Negative')],
)
print(report['status'], report['counts'], report['risks'][:6], report['manualPairs'][:6], report['unresolved'][:6])
```

- `opposites`: `(positive_part, negative_part, plane_point_mm, normal[, required_center_margin_mm])`，检查两侧件相对中面的有符号范围与镜像对称；只查确认的对称结构，不迫使自然不对称件做镜像。
- `paths`: `(id, start_mm, stop_mm, expected_first_object_or_None)`，射线应从物体外开始，`None` 表示该段不应命中物体；用于透空、遮挡、内件可达性。
- `seats`: `(id, supported_part, support, band_center_mm, direction_toward_support, half_span_mm, acceptable_gap[lo,hi]_mm)`，按有限带查间隙与穿透；范围过大、掠射、朝向错、找不到两面都要检查；对单层开放曲面用剖面确认。
- `clear`: 列出不允许相交的实件对；扫描枚举配对，严格交线/内部取样/含糊接触/未完成分别保留。未声明的交线仍要回看；内含探针是抽样，不证明全体积；带 budget/instances/render stack 的未核项单列。
- 返回 `status`: `rework` / `unresolved` / `review_samples`；`unresolved` 包含没有定向探测、预算、实例/修改器差异、未测量对象等。**没有任何定向探测时，即使没有风险也不是通过**。

## 6. 管接鞍口：`saddle_joint.py`

两根圆管从侧面相接时，平端向前会先在中部碰上主管，继续推可能穿入管壁，缩回又留缝。若实物以外壁贴合焊接，支管端部做与主管外形相配的凹口；若为穿孔/套接/卡箍/独立托片，按真实构造建模。

```python
from pathlib import Path
import runpy
HELPERS = Path(__file__).resolve().parent / 'helpers'
joint = runpy.run_path(str(HELPERS / 'saddle_joint.py'))
pieces = joint['saddle_joint'](
    origin_mm=(0, 0, 0), post_axis=(0, 0, 1), branch_axis=(1, 0, 0.35),
    post_radius_mm=18, post_wall_mm=2, branch_radius_mm=10, branch_wall_mm=1.5,
    post_half_mm=80, branch_end_mm=100, segments=64)
post = joint['add_piece'](pieces['post'], 'Saddle_Post')
branch = joint['add_piece'](pieces['branch'], 'Saddle_Arm')
```

适用边界：两条相交直轴、支管比主管细、主管长度覆盖切口、主管保留完整壁（盲接），支持可选的 `axial_gap_mm` 沿支管方向移开切口。**不处理**流体连通三通的开孔/内壁、异径弯管偏心交汇、焊趾/内外倒角/软包压缩。`cutAreaMM2` 是切口表面积，不是接触面积；`axial_gap_mm` 在斜接时各处法向间隙不同。多支管共用主管时统一角向分段，不堆叠多根主管。

## 7. 侧壁/口沿与轮廓带

- **`side_profile.py`**：浅圆件和深圆件可能包围框同高；相机抬高后口沿前后沿在画面拉开。先从原图辨认同一圈边界，沿侧面左右切线各量上沿到下缘距离与最大横宽，另记前后沿画面高度差；不要拿后沿最高点减前沿最低点当壁高。用 `side_profile(part, axis=(0,0,1), fractions=(0.1,0.9), reference_width_px=200, reference_sides_px=(80,None), reference_error_px=2)` 对求值几何取截面并比较；宽度归一化后 `scaledResidualPx` 正值表示模型在该侧显高；`ambiguous_tangent` 要查区间与剖面；观察像素差不等于真实尺寸误差。
- **`shape_bands.py`**：用于同画幅、同尺度的成对轮廓/负空间诊断。把可见材料/确认背景/不确定区分别标 1/0/−1；单色阈值在高光、透射、深影或与背景同色时不可靠，至少换一组判据并回看原图；不确定区留空。`compare(ref, cand, radii=[...], segments=[...], alignment='unknown')` 输出各采样圈/线段的缺失、多出、未知区间；跨越 0° 的缺口只算一次。未校正相机时只定位差异，不声明尺寸准确。
- **`clay_edges.py`**：灰模发白、接缝消失时，先分查灯光与几何：锁相机/取景/色彩管理，关辉光与镜头变形，用不透明灰模同一相机渲染 8-bit RGB PNG，并用 `read_rgb8` + `first_ids` + `measure_edges` 量化 `outer`/`between` 稳定边界。`weak` 样本只是复查线索；强反差可能来自噪声、硬阴影或穿出，需回看例图与几何。也可用 `run render` + `qa_style:'clay'` 取得灰模视图，但自动取景不是参考相机，精确比较要固定相机/画布。

## 8. 装配类检查的推荐顺序

1. **build.py 内先自检：** 生成后、保存前跑需要的 helper（`object_fit` 全局 / `joint_gaps` 连通 / `plane_seat` 支承 / `contact_lines` 接口测线），把报告写到项目 JSON（如 `assembly_report.json`）；`status='rework'`、`requiredSurfaceGaps` 非空、`vertex_inside_support`、未决项超标时抛错或明确警告，并在 `build.py` 顶部记录检查参数。
2. **build 后看 Mesh QA 与自动测量：** `stats.meshAudit`、`stats.engineMeasure`；`status` 的 `meshAudit` 与 `planReconciliation`（后者只是弱包络检查）。
3. **engine 审计：** 用 `clear_check`/`asm_scan`/`audit_connectivity`/`audit_overlap`/`audit_interference` 确认全件/指定接口；需要的只读检查写进 `plan.contract.engineChecks` 固定下来。
4. **修前/修后同一测线：** 先改共同基准或真实接口，再对照相同测线、旁线、实拍与灰模；不要统一把表面移开一点或沿最近点吸附来消交线。
5. **视觉对照：** `review compare` /（同机位匹配后）engine `visualreport_report` 复核修形没有破坏原图轮廓/开口/遮挡；`ledger` 记录缺陷与状态。
