# 表面与材质：几何手艺与 PBR 读感

本文是 `blender-craft` 的几何与材质参考。它讲的是“怎么做得可信、好看”：建模策略、倒角与连续性、修改器与拓扑陷阱、PBR 起点与程序化纹理路径。精确的标定公式、截面/放样约束与装配验收不在这里展开，交给 `blender-precision`；完整 PBR 金属/介电数值表和来源见 core 技能的 `references/pbr-values.md`。

## 1. 建模策略：先选对路，再谈技巧

| 目标 | 优先策略 | 为什么 / 注意点 |
| --- | --- | --- |
| 盒体、板件、壳体、底座 | 基础体 + 修改器（Bevel/Solidify/Array/Subdivision） | 可编辑、可复现、易调比例；先 Apply Scale 再加修改器 |
| 开孔、凹槽、嵌件窝 | 干净封闭体 Boolean，切后按角度倒角 | cutter 与主体都要封闭、法线正确；从 `solver='EXACT'` 起步；切完删 cutter；检查细长面、重叠面与法线 |
| 轴对称件 | 旋转体剖面（`ba_precision` 的 shapegen revolve） | 剖面写清外壁、口沿、内壁、内底；不要用放样硬凑回转体 |
| 有截面走势的壳体、车身、翼型 | 显式截面放样/扫掠/补片（runtime loft/sweep/patch） | 特征线共享边界；控制点克制；validate 的 `degraded` 不算通过；细节见 precision |
| 重复件（格栅、百叶、栏杆、螺钉） | 参数循环或 Array | 单位件先做好倒角与材质，再重复；数量/间距显式化并能在 plan 里追溯 |
| 薄壁罩体、板材 | 单面壳 + Solidify（even offset）或双层面 | 检查内外壁、口沿与倒角后的真实厚度；别让倒角吃穿薄壁 |
| 有机体块 | 低模控制笼 + Subdivision / Lattice / 局部顶点变形 | 保持低模可改；细分前先把主曲线与收放做对；不要一开始高密度 |
| 缝、槽、嵌条 | 真实几何或独立薄片 | 只用颜色画假缝会在侧光下消失；独立嵌条有厚度与高光，但注意别产生共面闪烁 |
| 表面微纹理 | Bump/粗糙度变化，而非微几何 | 微几何除非轮廓可读，否则既费面数又难导出；细测留给材质 |

**生成必须落在 `build.py`。** `blender_anything_engine` 只提供只读分析、规划和审计；`runtime` 里可用的生成/材质模块以 `engine catalog` 的 buildOnly 与 vendored runtime 为准。不要假设自动重拓扑、自动 UV 或自动材质存在。

## 2. 倒角与边缘层级

倒角是把 CG 从“硬邦邦的 CG 面”变成“有材料厚度的实物”的最便宜手段——前提是有层级。

- **宽度**：从整体最长边的约 0.2%–1% 起步试主倒角，小件/薄壁再收小；然后在实际预览尺寸下判断是否读得出来。倒角宽度通常应小于相邻壁厚/面宽的 1/3。
- **分段**：小边 1–2 段、常规转折 2–3 段、大半径圆角 3–4 段；段数过高不会自动更高级，反而增加面数与着色风险。
- **层级**：主轮廓转折最大，结构边次之，面板/小件用微倒角；避免所有边同一宽度。大倒角旁再叠小倒角可以做出“先圆后棱”的层次，但不要在每个面都叠。
- **角度限制**：用角度限制（如 30° 左右起步）让倒角只处理棱边，避免把圆面也倒一遍；具体阈值按对象调整。
- **Clamp/Overlap**：打开限制重叠（clamp overlap）避免自交，但仍要在求值网格里检查薄边与尖角。
- **法线**：倒角后配合平滑着色、sharp 边与 Weighted Normal / Smooth by Angle；Blender 4.1 之后旧的 auto smooth 属性已移除，Blender 5.x 里若提供 `shade_smooth_by_angle` / Smooth by Angle 修改器就用它，否则用 bmesh 的 smooth/sharp 标记控制。
- **布尔后倒角**：切完孔洞/槽口再按角度倒角，能让新的切边也抓到光；先清理布尔产生的细面与重叠顶点，再倒角。
- **不要用倒角救错误结构**：错误的体块比例、缺失的壁厚、堵死的负形，倒角只会让它们更模糊。

判断标准：在 `clay` 或中性柔光下，倒角应形成一条**连续、克制、宽度有变化**的高光带；若高光带断开、出现黑斑/亮点或把形体磨圆，就回退或调整。

## 3. 修改器栈：常见组合与求值检查

修改器顺序决定最终形态；没有万能顺序，但可以从常见起点试，并通过求值网格与渲染验证。

| 场景 | 可尝试的顺序 | 说明 |
| --- | --- | --- |
| 镜像硬表面 | Mirror → Bevel → Weighted Normal | 开启 clipping/merge，让倒角跨中缝；检查中缝双线与高频折痕；需要时在镜像前做局部细节 |
| 布尔开孔 | Boolean → Bevel → Weighted Normal | 主体和 cutter 都封闭；切后倒角让切边受光；检查共面与 sliver |
| 薄壳/罩体 | Solidify → Bevel →（按需）Subdivision | 先有厚度，再修口沿与边缘；even offset 起步，检查薄边是否被倒角吃掉 |
| 圆润外壳 | 低模笼形 + 支撑环 → Subdivision Surface | 先控制笼，必要时用 crease；避免细分前堆冗余环线；检查极点与接缝 |
| 重复单元 | 单位件倒角 → Array，或 Array → 端部倒角 | 重复的是同一个轮廓时先倒角更可控；阵列切出的端面需要受光时再在阵列后补倒角；以求值结果为准 |
| 有 UV/贴图的件 | 倒角/细分等几何修改器在 UV 展开前或按需要调整 | 修改器会改变求值后的 UV/曲率；贴图拉伸时检查求值网格而不是只看基础笼形 |

通用规则：

- **先 Apply Scale**（`bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)`，确保对象已选中且 active），再让 Bevel/Solidify/Array 决定实际宽度与厚度；负缩放要先修正。
- **保留可编辑性**：能用参数化修改器完成的，不必全烘成死网格；但交付前检查求值网格和导出结果。修改器在 GLB 导出时会应用求值结果（见 core build-guide）。
- **命名与清理**：修改器起可读名字（`Bevel_Edges`、`Solidify_Shell`）；删除临时 cutter、参考体与不再使用的试验对象，不留在最终场景里。
- **检查求值网格**：`wire` 看流向与密度，`stats.meshAudit` 看拓扑/法线/材质槽，`qualityAudit` 看空场景、无材质、异常三角数、无效包围盒、未链接对象等。先清错误再调外观。

## 4. 曲率、连续性与高光控制

对工艺形体来说，连续性不是数学考试，而是“高光经过这里时会不会突然折断”。

- **G0（位置连续）**：两片只是接上，转折处有明确边线；适合硬表面分件、面板缝、需要利落刀锋的地方。
- **G1（切线连续）**：接缝处切线方向连续，高光能连成一条带，但宽度/方向可能突变；适合大多数壳体过渡。
- **G2（曲率连续）**：曲率也平滑过渡，高光带宽度与流动更顺；适合需要“高级感”的主曲面、汽车/家电外壳。代价是控制更难、曲面更“软”，不要到处用。

实用方法：

1. **大面先顺，细节后加**：先检查主曲面在高光下的走势，再考虑倒角/接缝/纹理。
2. **控制点讲节奏**：截面/曲线/放样控制点的间距变化要平缓；突然加密或留很长一段直段会在高光里显出折痕。
3. **把极点和接缝放到不抢戏的位置**：细分球极点、旋转体封口、放样收尖处，如果正对主高光，容易显得“捏皱”；转到背面/底面或用结构盖住。
4. **用反射/柔光检查**：大面积柔光或中性环境反射能把曲率问题放大；在 `lookdev` 或 EEVEE 下看，比只盯 Workbench 有用。
5. **硬表面用支撑环/倒角控制折线**，不要靠无限细分磨平一切；该利落的地方保留清晰转折。
6. **使用 runtime 曲面时做 validate**：`geometry.surface` 的 loft/sweep/patch 写进 `build.py` 后，先检查 `ok` 与 `verdict`；`degraded`/`fail` 要当未通过处理。精确截面、连续性与装配方法交给 `blender-precision`。

## 5. 拓扑、法线、尺度与常见陷阱

### 5.1 拓扑与法线

- 封闭体法线朝外；负体积（向内法线）会导致导出发黑/翻转，先修。
- 清理退化面（零面积）、重复顶点/面、重叠共面（z-fighting）、内翻面、非流形边与松散点；散热孔/布尔切口附近最容易出碎面。
- 开口壳/平面有边界边是正常的（例如灯罩内壁、薄板），不要为了 `meshAudit` 的数字强行封口；但要知道哪些边是设计开口。
- n-gon 放在确定平坦且不被细分/变形的大面上；弯曲区域用四边面为主，避免极长极窄的三角形。
- 平滑与硬边：圆面高光出现“分段感”先看段数是否足够、是否被错误地 flat shade；出现脏阴影/黑斑先查法线、重叠面、Weighted Normal 与支撑环。
- 双面渲染/双面材质是补救，不是修复法线或重叠面的借口。

### 5.2 尺度、变换与数据块

- 场景单位是米，+Z 向上、底面 z = 0、正面朝 −Y；把尺寸设成真实量级，不要靠微小/巨大缩放后再调整相机。
- 非均匀缩放会让 Bevel 宽度、Solidify 厚度、法线表现变形；加修改器前 apply scale。
- 原点位置要可解释（底座中心、装配基准、旋转轴），方便后续定位与检查；父子关系/空物体尽量简单。
- 复制对象时确认 mesh data 是否共享；要独立倒角、独立材质或独立拓扑时给独立数据块。材质槽顺序保持一致，避免同名不同义。
- 隐藏对象仍可能进入统计/导出；临时 cutter、参考模型、测试灯、未使用材质在交付前清理或明确处理。

### 5.3 Blender 5.2/5.3 背景模式注意

- 优先 `bpy.data` 与 `bmesh`；`bpy.ops` 在后台对上下文敏感，调用前确保对象选中、active、处于 OBJECT 模式。
- 不要在 `build.py` 里调用 `bpy.ops.wm.read_factory_settings`：runner 已经给了一个空场景；重置会抹掉前面的工作。
- 不要提前 `sys.exit(0)`；让脚本正常返回，runner 才能保存场景与统计。
- 固定随机种子；同一脚本应可重复生成同一场景。失败先读返回的 `logPath`/日志尾部，而不是盲改。
- 修改器、材质、灯光、相机都必须由 `build.py` 生成；不要手工保存 `.blend` 或手改渲染图，否则会与脚本/证据锁脱节。

## 6. PBR 材质：数值起点与材料判断

> 下面的数值是**美术起点/合理范围**，不是从参考图测得的物理常数，也不是对具体产品的规格断言。使用 `review action=palette` 从参考取样后，也只能作为 `estimated` 起点；最终以渲染并排对比为准。更多金属/介电数值与来源见 core `references/pbr-values.md`。

### 6.1 先分清颜色空间

- Principled 的 **Base Color / Emission Color** 与 `material.diffuse_color` 是**场景线性 RGB（0–1）**；8-bit 图片、十六进制色、palette 的 `hex` 是 sRGB。
- sRGB → linear 标准转换：

```python
def srgb_to_linear(c):  # c in 0..1
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
```

直接把 `#808080` 的 0.5 填进 Base Color 会亮成约 sRGB 188，整体发灰发白；这是新手最常见的材质错误之一。

### 6.2 材料类别与起点

| 材料类别 | Base Color（线性） | Metallic | Roughness | 关键补充 |
| --- | --- | --- | --- | --- |
| 涂漆/搪瓷金属 | 漆色，约 0.03–0.60 | 0.0 | 0.25–0.50 | 涂漆是介电体；要亮面可加 Coat 0.5–1.0、Coat Roughness 0.03–0.1 |
| 塑料（亮面/半光/哑光） | 约 0.02–0.70，避免纯黑纯白 | 0.0 | 亮 0.15–0.30；半光 0.35–0.50；哑光 0.60–0.80 | 轻微色差/粗糙度变化防“塑料纯色”；表面颗粒用低强度 Bump |
| 橡胶/软胶 | 约 0.015–0.06 | 0.0 | 0.75–0.95 | 容易在暗部死黑，注意轮廓光与微弱反光；避免做得像湿塑料 |
| 裸金属（铝/钢/铜/黄铜等） | 金属反射色（铝偏中性，铜/金偏暖） | 1.0 | 抛光 0.05–0.15；拉丝 0.25–0.45；粗糙铸造 0.50–0.70 | Metallic 不要写 0.5；Workbench/无环境会发黑，必须在 EEVEE/lookdev 里看反射；拉丝可配合各向异性/方向纹理 |
| 玻璃/透明件 | 近白（1,1,1） | 0.0 | 0.00–0.05 | Transmission Weight 1.0，IOR 约 1.45–1.52；薄片用 Thin Wall/薄壁；透明度靠透射而不是把 Base Color 调暗 |
| 陶瓷/釉面 | 约 0.55–0.85 | 0.0 | 0.05–0.25 | 釉面高光窄而亮，可加薄 Coat；别把高光当基色 |
| 木材（未处理） | 约 0.12–0.45，暖色相 | 0.0 | 0.45–0.75 | 木纹用方向性 Wave/Noise + ColorRamp；清漆/油饰降低粗糙度并加薄 Coat |
| 织物/布料 | 约 0.20–0.70 | 0.0 | 0.75–1.00 | 可加 Sheen 0.2–0.5；避免用光滑塑料感；细纹靠 Bump/粗糙度变化 |
| 混凝土/石材 | 约 0.15–0.50 | 0.0 | 0.80–0.95 | 大尺度色差 + 细颗粒 Bump；避免均匀灰块感 |
| 发光体（灯罩/LED） | 发光颜色（按部件） | 0.0 | 0.30–0.60 | 只给真正发光的面；Emission Strength 从低值（约 0.5–2，小 LED 可更高）试起；不要让整个外壳发光 |

调参顺序建议：**材料类别 → Metallic → Roughness → Base Color → 分层/纹理 → 微表面**。先调粗糙度决定高光宽度，再调颜色；否则很容易在“颜色不对”和“高光不对”之间反复横跳。

### 6.3 分层与特殊输入

- **清漆/车漆**：Coat Weight 0.5–1.0，Coat Roughness 0.03–0.1；底色仍按漆色。清漆让高光更有“深度”，但会增加渲染成本与导出兼容性风险（GLB 转换时核对）。
- **玻璃/折射**：Transmission Weight 1.0；EEVEE 的折射/透射表现受引擎设置影响，插件预览不保证与 Cycles 相同；玻璃/液体在 GLB 查看器里也可能不同，交付前在目标查看器确认。
- **自发光**：Emission Color 是线性 RGB，Emission Strength 默认 0（关闭）；发光不会自动照亮周围，需要真实灯光或场景设置。插件预览无 bloom，发光小件看起来就是一块亮色，不要期待霓虹光晕。
- **金属**：Base Color 是反射着色；Metallic 1 时没有漫反射。大面积纯黑金属在无环境时必然发黑，先加环境/HDRI 再判断。
- **Alpha/透明**：能用真实几何/Transmission 表达就不用 Alpha 贴图；Alpha 排序与阴影在不同查看器差异大，若使用须在 GLB 目标查看器复核。
- **法线/凹凸**：Bump 节点影响着色法线，不改变轮廓；Normal Map 是 Non-Color 数据，方向/切线空间需与网格匹配。

### 6.4 材质组织与命名

- 按真实材料/表面处理拆槽，不按零件拆槽（两个铝件可共用一个材质）；材质名可读（如 `Enamel_Green`、`Metal_Brushed`、`Rubber_Matte`）。
- 同类复用，减少随机色与重复节点；修改时统一调整。
- `mat.diffuse_color` 与 Principled Base Color 保持一致（Workbench 读取视口色；EEVEE 读取节点）。本插件在渲染前会尽量把 Base Color 同步到视口色，但自己设置清楚最稳妥。
- 贴图只用项目内/用户提供文件；给图片设正确色彩空间；不要下载外链，不要加入可读标志、文字、真实人脸或敏感信息。

## 7. 程序化纹理路径

程序化纹理适合“大面积微妙变化 + 细颗粒 + 方向性纹理”，不适合替代建模或表达可读图案。推荐分层搭建，而不是一个噪声走天下：

| 层 | 节点路径 | 控制的观感 |
| --- | --- | --- |
| 大尺度色差 | Noise（低 Scale/高 Detail 视需要）→ ColorRamp → Mix 到 Base Color | 轻微明度/色相偏移、旧化、材质不均；幅度要小 |
| 粗糙度变化 | Noise → ColorRamp → Roughness | 高光宽窄变化、擦痕、手印、灰尘；比改基色更有效 |
| 微颗粒 | 高 Scale Noise/Voronoi → Bump（小 Distance、低 Strength） | 塑料颗粒、陶瓷砂点、金属喷砂、木孔；近看才出现 |
| 方向性纹理 | Wave/Noise + Mapping（旋转/拉长）→ ColorRamp | 木纹、拉丝、织物方向；注意同一部件方向一致 |
| 边缘磨损/污渍 | 几何遮罩/UV + Noise/Voronoi 混合 | 边角磨亮、接缝积灰；EEVEE/GLB 可移植性差，谨慎或烘焙 |
| 图案/标签 | 本地图片或 UV 贴图 | 只在参考明确要求时使用；不要编造可读文字或品牌 |

### 坐标与尺度

- **Texture Coordinate → Object** 适合需要跨部件一致尺度的程序化纹理（物体空间以米计）；`Generated` 按物体包围盒归一化，不同尺寸部件会尺度不一致；UV 适合图片/贴花。
- 加 Mapping 统一缩放/旋转/平移；同一材质的纹理尺度应与真实世界尺寸匹配（例如木纹以厘米级条带、塑料颗粒毫米级），并在不同部件之间检查是否突变。
- Noise `Scale` 越大特征越细；先用数量级估计（例如 1 m 物体上想得到 5 cm 斑块，Scale 约数十量级），再靠渲染微调，不要死记数值。
- Bump 的 `Strength` 从约 0.1–0.3、`Distance` 从毫米级或更小试起；过强会让表面像砂纸并暴露低精度法线问题。先定大形与色差，再加微颗粒。

### 示例：Principled 材质与微颗粒 Bump

```python
import bpy

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def make_pbr(name, linear_rgb, roughness=0.5, metallic=0.0, coat=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf is None:
        raise RuntimeError(f'{name}: Principled BSDF node missing')
    bsdf.inputs['Base Color'].default_value = (*linear_rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if coat and 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.05
    mat.diffuse_color = (*linear_rgb, 1.0)  # Workbench 预览色
    return mat

def add_micro_bump(mat, scale=180.0, strength=0.18, distance=0.0015):
    tree = mat.node_tree
    nodes, links = tree.nodes, tree.links
    bsdf = nodes.get('Principled BSDF')
    if bsdf is None:
        return
    coord = nodes.new('ShaderNodeTexCoord')
    mapping = nodes.new('ShaderNodeMapping')
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = scale
    noise.inputs['Detail'].default_value = 2.0
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = strength
    bump.inputs['Distance'].default_value = distance
    links.new(coord.outputs['Object'], mapping.inputs['Vector'])
    links.new(mapping.outputs['Vector'], noise.inputs['Vector'])
    links.new(noise.outputs['Fac'], bump.inputs['Height'])
    links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])

paint = make_pbr('Paint_Enamel_Green', (0.05, 0.12, 0.07), roughness=0.38, coat=0.4)
add_micro_bump(paint, scale=220.0, strength=0.12, distance=0.001)
```

节点名称/输入名以当前 Blender 5.2/5.3 为准；若某个 socket 不存在，先查实际节点再改，不要静默跳过。

### 程序化纹理与 GLB 的边界

- `.blend` 保留完整节点树；lookdev/EEVEE 预览可看到程序化效果。
- **GLB 不会自动烘焙程序化节点。** 导出主要携带 Principled 的基础因子（基色、金属度、粗糙度、发光等）和能读取的图片纹理；复杂节点网络、程序化噪声和 Cycles 专属节点通常不会进入 GLB。
- 如果 GLB 必须保有某种纹理，路径是：在项目内完成 UV → 用烘焙流程生成图片 → 把图片接入 Principled → 再导出并在目标查看器核对。插件不自动执行烘焙，这属于你或生产管线要显式完成并可复现的步骤；烘焙图片若被 GLB 嵌入，需检查 `glbReadback` 的 `imageCount`/`textureCount` 与文件体积。
- 只是在 Blender 里看效果而 GLB 允许素色时，优先用简单 Principled 因子 + 几何倒角表达材质，避免“Blender 里有纹理、GLB 里变素”的交付落差。

## 8. 材质与表面检查清单

- [ ] 材料类别正确（涂漆金属是介电体，裸金属 Metallic 1.0），颜色在线性空间合理，无纯黑纯白大面积；
- [ ] 粗糙度有明确意图与轻微变化，高光宽度符合材料；金属/玻璃在 EEVEE/lookdev 下看过反射；
- [ ] 大面、倒角、口沿的受光连续；无翻面、黑斑、重叠闪烁、明显分段；
- [ ] 纹理尺度与方向合理、无明显拉伸/接缝错位；图案不含未授权文字/标志；
- [ ] 贴图均为本地文件、色彩空间正确、无缺失；程序化节点与 GLB 的落差已知并接受或已烘焙；
- [ ] 材质命名可读、复用合理；Workbench 预览色与 EEVEE 观感一致；
- [ ] `stats.meshAudit` 无拓扑/法线/材质槽/缺失贴图警告（开口边界已解释）。

