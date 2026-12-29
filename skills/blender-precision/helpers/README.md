# Precision helpers

这些脚本复制自上游 `blender-modeling` 的 `references/*.py`（MIT；见 `../NOTICE.md`、`../LICENSE`），保持实现不变，部分脚本保留 `from dsh_blender_runtime... import ...`。在 `build.py` 中运行时，`scripts/ba_blender.py` 已经 bootstrap 了 vendored 的 `dsh_blender_runtime`，所以这些 imports 可直接工作。

## 怎么加载

**推荐：把需要的 helper 复制进项目再加载**，这样项目可独立重放（也可在 `plan.buildInputs` 里列出复制的 helper/参数文件）：

```text
<project>/
  build.py
  helpers/
    __init__.py
    joint_gaps.py
    ...
```

在 `build.py` 里：

```python
from pathlib import Path
import json
import runpy

HELPERS = Path(__file__).resolve().parent / 'helpers'

# 方式 A：runpy 加载单个脚本（无需包结构）
joint_gaps = runpy.run_path(str(HELPERS / 'joint_gaps.py'))['joint_gaps']
report = joint_gaps(roots=['Base'], required=[('Shade', 'ShadeHolder')],
                    exclude=['Backdrop'], max_gap_mm=0.1, search_mm=1.0)
Path(__file__).with_name('joint_gaps.json').write_text(
    json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

# 方式 B：sys.path + import（复制整个 helpers/ 目录并保留 __init__.py）
# import sys; sys.path.insert(0, str(Path(__file__).resolve().parent))
# from helpers.joint_gaps import joint_gaps
```

不要只复制单个 `.py` 文件到项目根目录后依赖同名模块冲突；固定放 `helpers/` 并只加载实际需要的文件。项目目录已由 runner 放入 `sys.path`，但 `helpers/` 子目录需要显式加上或使用 `runpy.run_path`。

## 使用边界

- 这些 helper 是**只读诊断**（除 `saddle_joint.add_piece` 会在当前场景新建对象），不会保存场景、不会替你修改几何，也不会自动批准装配/尺寸（返回值带 `automaticApproval: false` 或 `scope` 说明）。
- 世界坐标与距离用**毫米**；在 build.py 中先把修改器、变换、镜像等处理到最终求值状态，并给零件起稳定、唯一的对象名。
- 返回中的 `degraded`/`unknown`/`unresolved`/`renderStackReview`/`instances` 等未决项必须保留并解释；预算不足时提高/拆分检查或换测线，不能当通过。
- `tools/` 里的 `blender_anything_engine` 已覆盖常规审计（`audit_mesh`/`audit_connectivity`/`audit_overlap`/`audit_interference`/`clear_check`/`asm_scan`/`asm_gate` 等）。helper 是更细的补充，例如指定测线、有限支承带、局部管接或轮廓带比较；能用常规 engine op 解决的先优先用 engine。

## 文件与入口

### `contact_lines.py` — 局部测线的轴向间隙

```python
contact_lines(part, support, rows, *, half_mm, band_mm=None, budget=8000000)
```

`rows` 是 `(id, world_center_mm, direction)` 元组列表，方向从支承件指向被支承件（或相反，按接口定义统一约定）。返回每行的 `gapMM`（有符号轴向间隙）与 `overlapMM`（窗口内共同占据长度）；`state` 为 `measured`、`gap`、`below_band`、`sample_in_band` 或 `unknown`，未决原因在 `reason`。单条测线不证明整面接触、焊缝或稳定性；一个零件对可能有多个接点时按位置分别测。

### `joint_gaps.py` — 装配表面接近/分离

```python
joint_gaps(*, max_gap_mm, roots=(), required=(), exclude=(), search_mm=None,
           limit=2000000, node_limit=500000, pair_limit=20000)
```

返回 `groups`（仍可能接近的对象组）、`disconnectedFromRoots`（在宽松条件下仍连不到起点的组）、`requiredSurfaceGaps`（明确指定接口中已证明表面距离超限的配对）、`unresolved` 与逐对 `details`（`lowerMM`/`upperMM` 是证明下界/上界，不是猜测值）。`search_mm` 应大于 `max_gap_mm`。表面分离不能证明存在支承；内含时表面也可能很近，需要再查干涉/剖面。

### `plane_seat.py` — 有限平面落座

```python
plane_seat(part, support, origin_mm, normal, *, half_mm, band_mm, limit=64)
```

`normal` 从支承面指向被支承件，`band_mm=(lo, hi)` 是允许的有符号间隙带（须含 0 且落在 ±`half_mm` 内）。返回 `state`（`extreme_in_band`/`above_tested_plane`/`vertex_inside_support`/`unresolved`）、`minimumPlaneGapMM`、`observations`、`unresolved` 与 `offsetToPlaneMM`。倾斜物件的低侧边缘可能切入台面；每个独立支脚/台阶分别检查，单点相切不代表稳定或全接触。

### `object_fit.py` — 综合抽样审计

```python
measure(*, exclude=(), opposites=(), paths=(), seats=(), clear=(), limit=6000)
```

`opposites` 检查相向面范围；`paths` 给线段与预期首命中（`None` 表示应透空）；`seats` 给局部支承带；`clear` 列出不允许相交的零件对。返回 `status`（`rework`/`unresolved`/`review_samples`）、`counts`、`contacts`、`risks`、`manualPairs`、`unresolved`；无定向探测时 `unresolved` 会包含 `no_targeted_probes`，它不是通过。

### `saddle_joint.py` — 圆管鞍口生成

```python
saddle_joint(*, origin_mm, post_axis, branch_axis, post_radius_mm, post_wall_mm,
             branch_radius_mm, branch_wall_mm, post_half_mm, branch_end_mm,
             axial_gap_mm=0., segments=64)
add_piece(piece, name, collection=None)
```

返回 `post`/`branch` 的 `verticesMM` 与 `faces`；`add_piece` 在当前场景新建网格对象，不覆盖已有同名对象。适用于两条相交直轴、支管更细、主管保留完整壁的外贴鞍口；主管需被贯穿的三通、异径偏心弯管、焊趾/倒角/软包压缩要另行建模和复测。

### `side_profile.py` — 侧壁/口沿投影解剖

```python
side_profile(part, *, axis=(0,0,1), fractions=(.02,.98), camera=None, canvas=None,
             screen_up=(0,-1), reference_width_px=None,
             reference_sides_px=(None,None), reference_error_px=0.)
```

对单件旋转体/壳体按轴向分数取截线，返回左右边界、`widthPx`、`fullHeightPx`、`upper`/`lower` 的投影深度、`scaledResidualPx` 等。用于把侧壁高度与口沿前后投影分开；参考读数需按同一截面重新量，`reference_error_px` 只表示侧壁读数误差。

### `shape_bands.py` — 轮廓/负空间带比较（纯 Python/NumPy）

```python
compare(reference, candidate, *, center=None, radii=(), segments=(), samples=720,
        alignment='unknown')
```

输入为同画幅等大 2D 三元掩膜（1=材料、0=背景、-1=未知）；按采样圈 `radii` 或线段 `segments` 输出缺失/多出/未知区间与百分比。`alignment` 必须如实标 `unknown`/`fixed_camera`/`registered`；未配准只定位差异，不据此下尺寸结论；`diagnosticOnly: true`。

### `clay_edges.py` — 灰模边缘可读性

```python
read_rgb8(filename)  # Blender 内读取不透明 8-bit RGB PNG 的编码值
first_ids(width, height, *, exclude=(), camera=None, max_pixels=2400000)  # 求值几何 ID 图
measure_edges(rgb8, labels, *, step=2, weak=8., region=None)
```

`read_rgb8` 与 `first_ids` 需要在 Blender 内运行；`measure_edges` 用 RGB8 编码亮度找物体外轮廓（`outer`）与相邻件之间（`between`）的稳定边界，输出对比度分位数与弱边界样本。`weak` 只是复查线索，不是通过阈值；强反差也可能来自阴影、高光或穿出，必须回看图像和几何。
