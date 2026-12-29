# 标定、量测与误差边界

改编自上游 `multiview-calibration.md` 与 `参考图通用还原SOP.md` §3。保留公式与诊断口径，调用方式改为 `plan calibrate/measure`、`blender_anything_engine` 的 `reference`/`fit` 家族与只读复算脚本。

## 0. 先纠正：正交不推出三视共享同一 `px_per_mm`

正交只保证**每个视图内部**像素与毫米线性（同一视图 `s` 恒定、视内残差 ≈ 0），不保证三张图共享同一个 `px_per_mm`。三张图可以分别来自不同分辨率、裁剪或出图比例，却都严格正交。

| 视图 | ortho_scale | 1000 mm 标尺像素长 | px_per_mm | 改深度 2 m 的视差探针 |
| --- | --- | --- | --- | --- |
| front | 4.0 m | 480 px | 0.48 | 0.000 px |
| side | 8.0 m | 240 px | 0.24 | 0.000 px |
| top | 2.0 m | 960 px | 0.96 | 0.000 px |

三个视差探针全为 0 px → 三视都严格正交；`px_per_mm` 相差 300%。所以：

- **跨视互检先换算成毫米再比**（同一物理尺寸在各视各自标定后换算为 mm，看是否吻合），不要直接比 `s`。
- 只有另有“同一张工程图/同一次渲染/同分辨率同裁剪”的来源证据，才可声明并合并为共享尺度。

## 1. 什么时候用哪种标定

| 场合 | 做法 |
| --- | --- |
| 单图、已知同平面实长（产品尺寸、标尺、图纸） | `blender_anything_plan action=calibrate` 得该图该平面 `px/mm`；再 `action=measure` 量同平面像素对 |
| 正交多视图且能确认同出图尺度 | 先逐视校验（`engine reference/img_calib` 或 `plan calibrate`），再用共享尺寸检查是否可合并 |
| 三视来自不同来源/缩放 | 逐视各自标定，用共享尺寸换算 mm 互检；不合并 |
| 透视照片或广角 | 先核实镜头畸变与透视；`img_rectify` 仅用于可标定共面点；立体景物用投影/多视方法逐视核对，不假装正交 |
| 无任何实长 | 只写相对比例/像素；`scale.status='estimated'` 或 `'unknown'`，不伪造 mm |

## 2. 取点与逐视最小二乘

### 2.1 取点规则

- 每视在同一物理轴上取至少 **3 个互异位置**，尽量覆盖两端与中部；已知有向坐标 `u_mm` 与像素列 `px` 配对且同向；截图后保持统一原点。
- 仅已知线段长度时，用 `plan calibrate` 的 `known: [{label, p1, p2, mm}]`（同图同平面，1–8 条）或 `engine reference/img_calib`；不要把线段长度混进坐标拟合字段。
- 留出至少一条**未参与拟合**的真实尺寸，在至少两个能看清的视图量像素跨度（如正视/侧视共享高度、侧视/顶视共享长度），用来盲测与跨视互检。
- 记录 `view_id`、原图宽高、投影/相机、裁切与缩放；同一轮复测用同一组视图与画布。

### 2.2 逐视线性拟合（`px = cx + s·u`）

对每个视图，用至少 2 个不同 `u_mm` 拟合（最好 ≥3 个以检查线性）：

```text
s   = Σ(u_i − ū)(p_i − p̄) / Σ(u_i − ū)²        # px/mm
cx  = p̄ − s·ū                                  # u=0 所在像素列
r_i = |p_i − (cx + s·u_i)|                    # 逐点残差 px
resid_pct = max(r_i) / (s · (u_max − u_min)) × 100%
```

`s ≤ 0` 表示像素与毫米反号/点取错，先核查。至少 3 个互异位置才能检查视内线性；两点拟合残差恒为 0，只能初估比例。零点偏移 `cx − 图宽/2` 仅供参考，不能据此推定相机主点。

多视合并（仅当来源确认同尺度且跨视共享尺寸不冲突）：按每视 `sxx = Σ(u_i − ū)²` 加权，`s_combined = Σ(s_v·sxx_v) / Σ(sxx_v)`。

### 2.3 建议阈值与处置

| 判据 | 阈值 | 含义 | 处置 |
| --- | --- | --- | --- |
| 视内残差 | > 2% | 所用点不满足单一线性比例：透视、畸变或误标 | 先逐视核实再量 |
| 共享尺寸互差（换算成 mm） | > 3% | 两视对同一真实尺寸给出的毫米值对不上 → 两视互不相容（其中一视非正交/标尺错/量错） | 不要合并；逐视换算并标 `unresolved` |
| 各视 `px_per_mm` 互差 | > 1% | 不共享同一出图尺度 | **不等于透视**；逐视各自标定即可，只有另有同尺度依据才合并 |
| 零点偏移 | 参考 | 所选坐标零点与画面中心的差 | 复查取点；不能推出相机主点 |

记住：`s` 互差超限 ≠ 判透视。视内残差只检查采样点与线性尺度的一致性，不能证明整张照片正交；跨视共享尺寸用于换算成 mm 互检；`s` 互差用于判断能否合并尺度。

## 3. 跨深度误差：不是固定 ±5%

针孔投影下，等长且平行于成像面的线段在更远处会缩短，比例差约为：

```text
err ≈ Δz / (D + Δz)        # D = 相机到近处标尺的距离，Δz = 两点之间的深度差
```

实测（D = 8 m，直接投影量测）：

| 深度差 Δz | 相对近处比例误差 | 解析式 |
| --- | --- | --- |
| 0.25 m | −3.03% | −3.03% |
| 0.5 m | −5.88% | −5.88% |
| 1.0 m | −11.11% | −11.11% |
| 2.0 m | −20.00% | −20.00% |
| 3.0 m | −27.27% | −27.27% |

纪律：
1. 估不出 D 或 Δz ⇒ 该尺寸记 `unresolved`，不要顺手写“±5% 应该够”；
2. 想按比例量 ⇒ 让被测特征与标尺同深度，或做真正的相机标定（内参+外参）；
3. 该式不含镜头畸变、倾斜和标注误差；透视越强、倾角越大，误差越大。

## 4. 单应（`img_rectify`）只校正取点平面

四点单应对**恰好落在取点物理平面**上的点严格成立；离该平面的点误差随深度迅速放大。实测（在 z=0 平面取四角拟合单应，该机位 1 m ≈ 190 px）：

| 点离开 z=0 平面的距离 | 最大误差 | 折算 |
| --- | --- | --- |
| 0 m | 0.000 px | 0 mm |
| 0.05 m | 9.906 px | 52 mm |
| 0.20 m | 40.194 px | 211 mm |
| 0.50 m | 103.464 px | 543 mm |

纪律：平面参考（图纸翻拍、标定板、贴平的贴纸、地面标定框）可放心用单应；立体物（车、人、建筑、头盔）只有取点平面准，轮眉外扩、翼子板弧度、A 柱前倾、鼻锥纵深这些远离平面的特征会量错。要么只量靠近该平面的尺寸，要么走逐视/多视或真正相机标定，不能用单应覆盖整个立体物。

## 5. 本插件的标定/量测入口

### 5.1 `plan calibrate` / `plan measure`（轻量、单图单平面）

1. `ingest` 时加 `measurement_grid: true`，网格 id（如 `image-01-grid`）按 `coordinateSpace`（通常为源像素）读点；或用原图/帧/细节裁切自己的像素坐标（左上原点，x 右、y 下）。
2. 标定：

```json
{ "action": "calibrate", "project_dir": "D:/work/lamp", "image": "image-01",
  "known": [
    { "label": "base diameter", "p1": [596, 1272], "p2": [1058, 1272], "mm": 176 },
    { "label": "base depth", "p1": [800, 1210], "p2": [800, 1338], "mm": 176 }
  ],
  "plane": "base top plane", "tolerance_pct": 2, "notes": "176 mm base stated by the user" }
```

   也可用 `p1`/`p2`/`known_mm`/`label` 简写给单条；`plane` 必填才可能得 `confidence: 'measured'`；多条长度互差超过 `tolerance_pct`（默认 2%）时 `status: 'inconsistent'`、`confidence: 'estimated'`。输出记录到 `references/calibrations.json`，返回 `planEvidence` 供粘贴进 `plan.evidence`。

3. 量测（只限同一标定图、同一平面）：

```json
{ "action": "measure", "project_dir": "D:/work/lamp", "calibration": "cal-01",
  "pairs": [
    { "label": "base height", "p1": [100, 100], "p2": [100, 144] },
    { "label": "shade diameter", "p1": [420, 350], "p2": [700, 350], "part": "shade", "dimension": "x" }
  ] }
```

   每对返回 `px`、`mm`、`m`、继承的 `confidence`/`plane`；记录追加到 `references/measurements.json`。`part` 与 `dimension`（`x`/`y`/`z`）必须成对出现，标记者进入 `plan.contract` 的 `dimensions` 检查：同一 part+dimension 下所有标记（包括 estimated）都计入 spread，只有 `confidence: 'measured'` 且标定带非空 `plane` 的值才能满足该轴。

**边界：** `calibrate`/`measure` 是 2D 图像平面直尺，不校正透视深度或镜头畸变，不求解相机。基座平面的尺度不能量靠近相机的灯罩口；正视图尺度不能用于侧视图。每个视图/深度平面分别标定，跨平面值保持 `estimated` 直到另证。像素端点本身的取点误差是最大误差来源之一；用网格、细节裁切与多条已知长度。

### 5.2 engine `reference` 家族（多视与图像工具）

先 `blender_anything_engine {action:'help', family:'reference', op:'img_calib'}` 看当前签名与参数，再 `{action:'call', project_dir, family:'reference', op:'img_calib', args:{...}}`。常见 op：

- `img_calib`：逐视拟合 `px/mm`（由已知长度）并跨视检查共享尺寸；`known_len`/`shared` 字段以 help 为准。结果用于说明逐视尺度与共享假设是否成立，不自动做相机求解。
- `img_measure`：由 `px_per_mm` 或标定把像素跨度换算毫米，可与期望值比对；也可作为对 `plan measure` 的独立复算通路（但不要用同一组端点与同一条公式假装独立）。
- `img_digest`/`img_scan`/`img_probe`：轮廓、对称、直线、孔、可读性、边缘/圆/距离/剖面探针；先看清图再取点。
- `img_crop`/`img_annotate`/`img_diff`/`img_rectify`：局部放大、标注、剪影差分、共面透视校正。输出路径由工具托管，不要传 `out`/`out_dir`/`file` 等；相对输入路径按 `project_dir` 解析。

### 5.3 轮廓拟合 `shapesolve_solve`

engine `fit/shapesolve_solve` 把参数化几何拟合到一张或多张正交参考剪影，返回最优参数、逐视分数与敏感性。它属于 `mode: 'scene'` 的只读 op（需要已有 `scene.blend`，先 build 一个可比较的白模再拟合）。使用纪律：

- 仅用于可匹配其正交投影的输入；透视/强畸变图只能做趋势，不能当精度结论；
- 结果必须换通路复核（另一视图、独立剖面、实测尺寸、世界 AABB/审计），不能拿目标函数分数当验收；
- 拟合优度高也可能把孔封死、把侧面做薄或把按钮放错；主形与辨识特征优先。

## 6. 自证：怎么知道标定是对的

- **有真值时：** 用正交相机渲图，`px_per_mm = 渲染宽度px / ortho_scale_mm`；与标定值对比，目标误差 ≤ 1%。这只在同一正交设置下成立；换 `ortho_scale` 或分辨率，`px_per_mm` 就变。
- **没真值时：** 留一条已知尺寸不参与拟合，做盲测；盲测偏差 > 2% 说明该图不适合按比例量。
- **跨视自证：** 给一条共享尺寸，看两视换算 mm 互差是否 ≤ 3%；若各视缩放不同，保留逐视换算。
- **多点一致性（`plan calibrate`）：** 同平面多条已知长度；`consistent` 仅说明这些长度互相支持，不证明整张图正交或整件立体都准。

## 7. 同一视图的关键点复核

轮廓重合但把手、孔、灯角、窗框、五官或旋钮仍可能偏移。**先在原参考上定点，再看候选**；标志点应能通过形状唯一指认（铰链圆心、缝线交点、口沿与中心线交点），不要把反光点当固定几何点。轮廓切点会随视角变化，需在各自投影中重新取点。

每视保存 `view_key = (视图编号, 原图宽, 原图高, 投影与裁切记录编号)`；最后一项关联投影类型、相机内外参、根变换基准、像素宽高比、渲染比例与裁切记录。先检验实际视图相符，再比较。图像坐标原点为左上边界，右下边界为 (W,H)，第一个像素中心是 (0.5,0.5)。

独立复算示例（容差按图纸公差或事先记录的像素定位误差设；`None` 表示只量不判）：

```python
from math import hypot, isfinite

def landmark_errors(view_key, candidate_key, reference, candidate, span_px, tolerance_px):
    if view_key != candidate_key or len(view_key) != 4:
        raise ValueError('视图、投影或裁切记录不一致')
    view, w, h, setup = view_key
    if not (view and setup and w > 0 and h > 0 and reference and isfinite(span_px) and span_px > 0):
        raise ValueError('缺画布、关键点或有效参考跨度')
    def point(p):
        if p is None: return None
        x, y = map(float, p)
        if not (isfinite(x) and isfinite(y) and 0 <= x <= w and 0 <= y <= h):
            raise ValueError('坐标越界或非有限值')
        return x, y
    rows, unknown, outside = [], [], []
    for name, p in reference.items():
        p, q = point(p), point(candidate.get(name))
        if p is None or q is None:
            unknown.append(name); continue
        dx, dy = q[0] - p[0], q[1] - p[1]
        distance = hypot(dx, dy)
        tol = tolerance_px.get(name)
        if tol is not None:
            if not isfinite(tol) or tol < 0: raise ValueError('无效容差')
            if distance > tol: outside.append(name)
        else:
            unknown.append(name)
        rows.append(dict(name=name, dx_px=dx, dy_px=dy, error_px=distance,
                         span_pct=100 * distance / span_px, tolerance_px=tol))
    rows.sort(key=lambda row: row['error_px'], reverse=True)
    return dict(view=view, measured=len(rows), required=len(reference), rows=rows,
                worst=rows[0] if rows else None, outside=outside, unresolved=unknown,
                state='outside' if outside else 'unresolved' if unknown else 'within')

# 同一相机正面：外壳/指示灯未动，偏差发生在旋钮。
key = ('speaker_front', 1000, 800, 'ortho_01_full')
ref = {'knob': (720, 450), 'led': (800, 300)}
obs = {'knob': (732, 445), 'led': (800, 300)}
result = landmark_errors(key, key, ref, obs, 800, {'knob': 3, 'led': 2})
assert result['outside'] == ['knob'] and result['worst']['error_px'] == 13
```

例中旋钮右偏 12 px、上偏 5 px，二维误差 13 px，占参考跨度 1.625%。先核对模型中的旋钮轴线与前板安装孔，再把该组特征往图中左下修；只有已知同平面尺度时才换算毫米。保留 `outside`、`unresolved`、`measured/required` 与最差点。

### 7.1 从 Blender 获取候选点（build.py 或独立检查脚本）

适用于完整画布、方形像素、未经过镜头畸变/合成变换的透视与正交相机。局部点先经求值后的 `matrix_world` 变换；同一帧求值；点来自实际成品网格、轴心或绑定标记；先用深度/可见性检查或原位叠图剔除被挡点（投影函数本身不检测遮挡）。

```python
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

def project_point(scene, camera, xyz, canvas):
    r = scene.render
    if (camera.data.type not in {'ORTHO', 'PERSP'} or r.use_border or
            r.pixel_aspect_x != r.pixel_aspect_y or r.resolution_percentage != 100 or
            tuple(canvas) != (r.resolution_x, r.resolution_y)):
        raise ValueError('需同尺寸完整画布、方形像素和 100% 输出')
    q = world_to_camera_view(scene, camera, Vector(xyz))
    if not (camera.data.clip_start <= q.z <= camera.data.clip_end and 0 <= q.x <= 1 and 0 <= q.y <= 1):
        return None
    return q.x * canvas[0], (1 - q.y) * canvas[1]
```

### 7.2 把偏差变成一次可核实修改

沿用音箱例：前板在 XY 平面，相机从 +Z 正交看向原点，画面向右对应 +X、向上对应 +Y，1000 px 覆盖 1000 mm。旋钮中心在 (232, −45) mm，测得 Δx = 12 px、Δy = −5 px → 保持机位与指示灯不动，旋钮组件在板面平移 (−12, −5) mm，中心变为 (220, −50) mm；复投影应落到 (720, 450) px。同时检查安装孔、背后轴线和面板余量；若轴线属于锁定尺寸，先恢复约束再查视图。

该一步换算只用于已标定、同向的正交平面。斜视/透视时把对应像素的视线与已知安装面求交，或联合不同机位求解；没有深度依据时保留不确定性，不能用图像像素差直接平移三维物件。

## 8. 在合同与计划里使用标定

- `plan calibrate` 的 `planEvidence` 可粘贴进 `plan.evidence`；`measure` 的标签值进入 `dimensions` 检查。
- 若合同要求 `dimensions`：`requiredParts` 默认是 `confidence: 'measured'` 的 parts（或显式列出）；每个 required part 的 `dimensions_m` 必须存在，x/y/z 三轴都要有 measured-basis 标记量测（带 `plane`），偏差和 spread 都在 `toleranceMm` 内；estimated 辅助值不能顶替，但会参与 spread。
- 若合同要求 `builtDimensions`：build 会自动运行 `audit_measure` 并把回执锁进证据；复用 `parts[].objects` 作为零件→对象映射（缺省 `[part.id]`），比较世界 AABB。不要用构建时自己的 `Object.dimensions` 作为唯一验收，二者在旋转/缩放时可能不同；斜放件要额外用独立剖线/helper 复核局部尺寸。
- 需要多视/同机位验收时，`review compare` 的自动取景图不是同机位；用 engine `visual/visualreport_report` 或 `qc_compare*` 前先解决参考与渲染的画布、裁切、投影与相机匹配，并保留未配准结果。
