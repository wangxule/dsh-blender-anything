# 截面、放样、旋转体与曲面（build.py 方法）

改编自上游 `曲面算法.md` 与 `参考图通用还原SOP.md` 的形体方法部分。上游的曲面/生成算子在本插件中属于 **build-only**：写入 `build.py`，通过 `ba_precision` 或 `kit` 调用 vendored runtime；engine tool 只做规划/站表提取/只读审计，不替你在场景中生成几何。

## 0. 运行时入口与单位

```python
from ba_precision import api

shapegen = api('geometry.shapegen')   # draft / plan / sections / loft / fit / regions / panels / revolve
surface = api('geometry.surface')     # loft / sweep / patch / tessellate / validate / export
suite = api('workflow.audit')         # 可选：build.py 内只读审计（也可在 build 后用 engine call）
```

- 长度入参/回执一般为**毫米**，运行时按 `scene.unit_settings.scale_length` 折算；`build.py` 场景保持默认米制（`scale_length = 1.0`，1 单位 = 1 m），输出即正确物理尺寸。
- 所有生成结果先检查 `ok`；有 `verdict` 时读三态：`pass`/`fail`/`degraded`。`degraded`（检查没跑成/超面数/量不到）**不是通过**。
- 同 spec（含 tessellation）应可复现：`spec_hash` 相同、顶点一致；对象名不影响 hash。固定随机种子，不在 build.py 里做不可复现的操作。
- 几何对象命名稳定，并在 `plan.parts[].objects` 中映射到 part，供 `builtDimensions` 与合同使用；需要外部参数文件时写进 `plan.buildInputs`。

## 1. 先选对形体通路

| 需求 | 方法 | 运行时入口 / 备注 |
| --- | --- | --- |
| 轴对称（瓶、罐、轮毂、灯罩、花瓶、喷口） | 单条母线 `[r_mm, z_mm]` 绕轴旋转；**不要用放样** | `shapegen('revolve', {profile, name, axis:'Z', segments, angle_deg})`；多体量用 `{parts:[{profile, at:[x,y,z]_mm, name, segments}]}` |
| 左右对称、前视轮廓可读、断面类型近似 | 站表 + 截面 + 放样/特征线 | engine `planning/shape_sections` 可提取站表/截面；build.py 用 `shapegen('sections', ...)` → `('loft', ...)`，或 `surface('loft', ...)` 显式给截面 |
| 有弯度/不对称/精确控制截面（翼型、机匣、异形件） | 逐站显式闭合轮廓放样 | `surface('loft', {sections:[{z_mm, points_mm:[[x,y],...]}], closed, degree, continuity, tessellation, name})` |
| 恒定/渐变截面沿路径延伸（管、梁、裙边、线缆） | 扫掠：平行传输标架 + 累积 twist + 逐点 scale | `surface('sweep', {profile_mm, rail_mm, orientation, twist_deg, scale, closed, tessellation, name})` |
| 四边过渡/局部曲面 | 张量积 clamped B-spline 面片 | `surface('patch', {control_grid, degree_u, degree_v, tessellation, name})`（行=u、列=v） |
| 规则阵列/分件/多体量 | 先母件，再镜像/阵列/分件；共享边界或真实接合 | `shapegen('regions'/'panels', ...)`、`geometry.geo`、普通 bmesh/修改器；装配后用 engine `clear_check`/`asm_scan` 验证 |
| 硬表面盒体/开孔/倒角 | mesh/bmesh + Bevel/Solidify/Array/Boolean/Subdivision | 普通 bpy/bmesh；布尔优先两件干净闭合网格 + `solver='EXACT'`，清理切割体 |

`shape_plan(object_class=...)` 会在规划阶段返回类别协议与建议通路的说明；它不生成几何。不认识的品类用 `generic` 再按几何分解。

## 2. 曲面算法（`geometry.surface`）

### 2.1 操作与参数

| op | 关键参数 | 输出/说明 |
| --- | --- | --- |
| `loft` | `sections=[{z_mm, points_mm:[[x,y],...]}]`、`degree`(1–7)、`continuity`(`G0`/`G1`/`G2`)、`closed`、`tessellation{u,v}` | 插值型 B-spline 过截面；z 沿 v 线性；返回对象、顶点/三角数、bbox_mm、spec_hash、spec |
| `sweep` | `profile_mm`、`rail_mm`、`orientation`(`auto`/`up_z`/`up_y`/`fixed`)、`twist_deg`、`scale`、`tessellation`、`closed` | 平行传输标架 + 累计 twist + 逐点 scale |
| `patch` | `control_grid=[[[x,y,z],...],...]`、`degree_u`/`degree_v`、`tessellation` | 张量积 clamped B-spline 面片；单张 patch 无内部接缝连续性检查 |
| `tessellate` | `spec_or_object`、`quality`/`tessellation` | spec→生成网格；已有对象→烘焙求值网格；副本不要与原件同时参与装配检查 |
| `validate` | `spec_or_object`、`continuity`/`curvature`/`self_intersection`/`thickness` 开关、`min_thickness_mm?`、`max_curvature?`、`max_tris` | `verdict` 三态 + `metrics`/`checks`/`defects`/`skipped`/`next`；开放曲面厚度为 n/a，不是 fail |
| `export` | `spec_or_object`、`out_dir`、`name`、`apply_modifiers`、`selection_only`、`max_tris?` | 直接导 GLB；最终交付仍走 `blender_anything_run action=export`，并做 `glbReadback` |
| `blend`/`offset` | — | 纯 Python 未实现（需 OCCT/外部后端）：明确 `ok:false`；不要依赖它们做高级圆角/偏置 |
| `fit` | — | 未实现；用 engine `shapesolve_solve` 或手工参数/站表拟合 |
| `help`/`selftest` | 无参 | 查看完整参数/自检；以当前 runtime 返回为准 |

SurfaceSpec 字段：`kind`(`loft`/`sweep`/`patch`)、`units:'mm'`、`degree`(1–7)、`continuity`(`G0`/`G1`/`G2`)、`closed`、可选 `constraints{min_thickness_mm, max_curvature_1_per_mm, g1_tol_deg, g2_tol_ratio}`、`tessellation{u,v}` 或 `quality`。

### 2.2 局限要如实说

- 截面之间是 B-spline 插值（过点），z 沿 v 线性；不是通用 NURBS。
- 连续性只在有缝方向可查（loft 的周向接缝 / sweep 闭合接缝）；单张 patch 不检查内部缝的连续性。
- 曲率/厚度是离散近似，对三角化密度敏感，不能作为制造认证；三角数超 `max_tris` 或厚度量不到会 `degraded`。
- 不要用 `surface_validate` 声称两个不同对象之间满足指定连续性；按设计另验接缝、间隙与法线。

## 3. 截面与站表方法

### 3.1 截面点从哪里来

- 在顶视、侧视与局部斜视上标出过渡起点、最宽处、拐点与终点；把站放在形状真正改变的位置，平缓段先少放，发现误差再补。
- 有连续弯面的部件：从正面取每站左右边，侧面取拱高与谷底。设每站中线 `c`、局部横向 `u`、法向 `n`、半宽 `w`、拱高 `h`，横向参数 `t ∈ [−1, 1]`：

```text
p(t) = c + w·t·u + h·(1 − t²)·n
```

  左右不对称时分别拟合两侧宽度与隆起；相邻截面沿用上一站投影到新切平面的横向，方向反了就翻回。转折突变处拆件。
- 沿法向给厚度；在曲率最紧处查内层折叠和端口自交。薄壁先画“外壁 → 口沿 → 内壁 → 内底”的闭环，凹角/狭颈检查内偏移保序。
- 每站按实际弧长排点，保持一致的起点与绕行方向，逐站保持特征顺序。长度方向的脊线/窗台/折角要贯穿时，在该线处分片，让它成为两片共享的首末边界。

### 3.2 变化截面与对齐陷阱

- 自动站表/单截面放样常把每站的收束形状一起缩放，正面图又是各纵深投影的并集；形状随长度变化时逐站控制截面，尤其是车身、外壳、头盔、扶手、船艏、翼根。
- `surface_loft` 按各断面的弦长重采样：即使每站点数相同，中间第 k 个点也未必纵向对齐；有贯穿特征线时拆片或改用显式站表/参数化导线。
- `surface_loft` 的纵向是局部 Z，截面是局部 XY。主纵轴不是 Z 时（如车身 X 轴），可把每站写为 `z_mm = 车身X`、`points_mm = [[车身Y, 车身Z], ...]`，生成后用正交旋转/矩阵把局部坐标映射到世界；保持右手系、单位与绕序。
- `closed=True` 只闭合并周向；纵向两端仍是边界。实心件需另做端盖与连接；开口面板按用途加回边、厚度或与相邻面拼接；同位置顶点不自动等于焊合。真实板缝保留设计间隙。

### 3.3 可复现的变化截面示例（在 build.py 内）

以下数字仅为示意，实际使用自己的站表与截面：

```python
import bpy
from mathutils import Matrix
from ba_precision import api

def variable_section(name, stations):
    if bpy.data.objects.get(name) is not None:
        raise ValueError('请使用新的部件名')
    surface = api('geometry.surface')
    result = surface('loft', {
        'name': name, 'closed': False, 'degree': 2, 'continuity': 'G1',
        'tessellation': {'u': 33, 'v': 31},
        'sections': [{'z_mm': x, 'points_mm': yz} for x, yz in stations],
    })
    if not result.get('ok') or not result.get('object'):
        raise RuntimeError(result)
    obj = bpy.data.objects[result['object']]
    obj.matrix_world = Matrix(((0, 0, 1, 0), (1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
    bpy.context.view_layer.update()
    check = surface('validate', {'spec_or_object': obj.name})
    if check.get('verdict') != 'pass':
        raise RuntimeError((check.get('verdict'), check.get('defects'), check.get('error')))
    return obj

stations = [
    (0,    [[650, 650], [510, 672], [290, 686], [90, 690], [0, 690]]),
    (300,  [[755, 715], [605, 754], [330, 764], [95, 769], [0, 769]]),
    (700,  [[795, 810], [655, 855], [365, 853], [98, 855], [0, 855]]),
    (1000, [[760, 880], [615, 893], [350, 899], [92, 901], [0, 901]]),
]
obj = variable_section('Example_HoodHalf', stations)
```

该例的 31 排顶点覆盖 30 等份；任意站位要用截平面与求值网格的交线量测，不能随手拿最近顶点代替。0.1 mm 坐标换算检查不是还原公差。

### 3.4 曲面不顺/异常时的排查

| 现象 | 区分原因 | 修法与复核 |
| --- | --- | --- |
| 中心形成凹沟 | 查中心点与相邻支撑点在镜像面法向的斜率，核实是否有双层面 | 对称处对齐中心点，调整横向切线，检查焊缝；有设计脊线则保留 |
| 肩线从前向后漂移 | 同一纵向截平面量对应特征；弦长重采样可能让索引错配 | 以肩线为界拆片，共用同一边界，沿界线查间隙与法线夹角 |
| 中段鼓包或反弯 | 原始站与中间站分别测宽高；先排除断面起点翻转与离群值 | 减少冗余约束、降低插值次数或增加有依据的中间站；不能只提高 tessellation |
| 某片正常，转动反射带跳变 | 看连接边是否重合，再查两侧切平面与法向变化 | 连续边对齐相邻控制行方向与间距；补片先位置连续再看切向；真实板缝分别收边 |
| 杯口/头盔/机壳正面像，斜看像实心 | 对照外形、开口与内壁断面 | 把外壁、口沿、内壁拆开查；开口边界、厚度与遮挡单列，不用黑色面片伪装空腔 |
| `validate` 返回 `degraded` | 自交/厚度没跑成、超面数/预算或量不到 | 按 `defects`/`skipped` 补查或降密度/拆件；`degraded` 不算通过 |

## 4. 凹腔、开口与贴面

**先看要复现的边界：** 贴花只改颜色；孔洞有内轮廓；盲腔有口沿、侧壁和后壁；通孔能看到后方。灯组装饰线/外罩/发光体可沿表面铺，但灯腔应由前脸与翼子板共同让出空间。壳体切开时保留原件，先局部建回边与凹面，再查反面是否误切。

检查三件事：① 在临时检查副本移除/隐藏贴面与遮挡物，看两侧轮廓与截面；② 对照已知深度方向量口沿与后壁差；③ 从斜角看遮挡次序。盲腔不能用稍向外浮的黑色面片交差；真实封闭装饰槽不应强做成通风孔。检查后恢复隐藏对象。

### 4.1 对求值网格量射线深度

传世界坐标起点与朝物体内部的方向，读最近命中距离（场景长度单位）。每侧靠近入口取口沿点，另取内部多点；曲面上先建立同一局部切平面，从该面等距发射平行射线，扣除背景曲率或按相邻截面复核。用最终求值对象，不把参考代理、备份、切割体、装饰贴面算入。

```python
import bpy
from mathutils import Vector

def nearest_shell(objects, start, direction, reach):
    start = Vector(start)
    axis = Vector(direction)
    if not objects or axis.length < 1e-10 or not (reach > 0):
        raise ValueError('缺少对象、射程或有效方向')
    axis.normalize()
    graph = bpy.context.evaluated_depsgraph_get()
    hits = []
    for name in objects:
        ob = bpy.data.objects.get(name)
        if ob is None or ob.type != 'MESH':
            raise ValueError('需要真实网格对象 ' + name)
        ev = ob.evaluated_get(graph)
        world = ev.matrix_world.copy()
        inv = world.inverted()
        origin = inv @ start
        segment = inv.to_3x3() @ (axis * reach)
        ok, hit, normal, face = ev.ray_cast(origin, segment.normalized(), distance=segment.length)
        if ok:
            depth = ((world @ hit) - start).dot(axis)
            hits.append((depth, name, face))
    return min(hits) if hits else None
```

例：同一局部平面上左右口沿命中均为 40 mm、中心区 65 mm → 沿指定方向凹入 25 mm。若三处均约 40 mm，先查是否有残留同形底壳或未切除封口面；未命中可能来自通孔、射程不足、未选中后壁或射线偏离，**不能把 `None` 当通孔通过**。局部量测只覆盖所选点附近。

### 4.2 装配后通路/窗口复测

用同一组世界坐标射线跑两次：先只查目标零件，再查装配中所有可能遮挡的实体（内衬、背板、橡胶垫、装饰面、紧固件），排除地面/背景/备份/无关对象。先用一条落在邻近实体上的对照射线确认方向、坐标、单位与射程，再沿通路中心与内侧多点量。射程覆盖规定装配区间，不能止于单层壁厚。显示窗/灯箱/铭牌还要在正面与斜视检查四角/四边，确认内容层不越界；透明叠层/折射/实例不能只用几何首命中判定。

## 5. 与审计/合同配合

- 生成后先 `run build`：`stats.meshAudit` 给求值网格的边界/非流形/退化/法线/材质槽等提醒；`stats.engineMeasure` 是自动 `audit_measure` 回执；合同 `engineChecks` 中的只读 op 也在 build 时执行并锁定。
- 需要显式审计时用 engine `audit/audit_mesh`（`self_intersect:true` 才检查自交）、`audit_scene`、`audit_connectivity`、`audit_gate`、`audit_overlap`、`audit_interference`；`degraded`/`unresolved`/`analyzed:false` 都不是通过。
- 大件/薄壁/复杂曲面建议在 build.py 末尾调用 `surface('validate', ...)` 或 `workflow.audit` 的 `mesh` 做早检，把结果写入项目 JSON；最终验收仍以 review/合同 + 独立复核为准。
- `geometry.geo`、`mesh_fix`、`sculpt`、`uv_tools`、`assembly.assembly` 的 merge/repair/export 等属于 build-only；不要把 `export` 当成最终交付门，交付统一走 `blender_anything_run action=export`，并检查 `glbReadback`。
