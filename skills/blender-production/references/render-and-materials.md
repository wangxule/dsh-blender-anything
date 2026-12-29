# 渲染与材质落地：从 `.blend` 到可交付资产

本文面向 production 阶段：如何把材质、贴图、灯光与相机整理成可复现、可导出、可交接的状态。基础 PBR 数值与灯光语言见 `blender-craft` 的 `references/surface-and-material.md`、`references/lighting-and-presentation.md`；工具边界见 `../SKILL.md` 与 `blender-anything` 的 SKILL.md。

## 1. 生产场景整理

进入导出前，先把场景整理成“别人接手也看得懂、导出也稳定”的状态：

- **单位与坐标**：米制、+Z 向上、底面 z = 0、正面朝 −Y；三轴尺度在合理范围（不是 0.001 也不是 1000）；需要时已 apply scale。
- **命名**：主要对象、材质、集合、灯光、世界使用可读且稳定的名字；与 `plan.parts[].objects` 对应；不要留一堆 `Cube.001`、`Mesh.003`。
- **集合/层级**：按部件或功能分组，层级不要过深；避免未链接到场景的孤立对象（`qualityAudit` 的 `unlinked-objects`）。
- **清理**：删除临时 cutter、参考体、测试灯、旧版本副本；未使用材质/网格/图像可在确认无引用后清理（不要删除仍在使用的贴图）；不要删除设计上需要的开口或隐藏细节。
- **修改器**：保留有意义、可编辑的修改器；确认求值后的形态与导出结果一致；临时开关（例如只在视口显示的修改器）不要带进交付。
- **相机与灯光**：若保留，命名可读、位置可解释；记住 GLB 不导出它们；若只给外部渲染管线使用，在交付说明里写清。
- **参数化**：把关键尺寸、材质参数、贴图路径、灯光位置放在 `build.py` 顶部或项目 JSON 中；被 `build.py` 读取的项目内参数/贴图/HDR 文件列入 `plan.buildInputs`，让证据锁覆盖它们；随机细节固定 seed。

## 2. 材质与贴图：以 GLB 可移植性为约束

### 2.1 先理解 GLB 能带走什么

GLB（glTF 2.0 二进制）以 **metallic-roughness PBR** 为核心。Blender 的 Principled BSDF 中与核心最接近的输入：Base Color、Metallic、Roughness、Normal、Emissive、Alpha、IOR、Transmission 等；其中一些（如 Transmission、Coat、Sheen、Specular 等）可能依赖 glTF 扩展，**导出器与目标查看器的支持程度不同**。因此：

- 交付前用 `glbReadback` 看 `materialCount` / `textureCount` / `imageCount` / `binBytes`，并在实际目标查看器（或重新导入 Blender）中核对金属、粗糙度、透明、发光与贴图；
- 不要假设“Blender EEVEE 里好看 = GLB 里一样”：复杂节点图、混合层、程序化噪声、渲染器专属节点不会神奇地进入 GLB；
- 若关键外观依赖扩展材质（清漆、透射、Sheen 等），要确认目标查看器支持；不支持时准备简化方案（例如把透射改成透明/简化玻璃、把清漆简化为较低粗糙度的漆面），并在交付说明写明差异。

### 2.2 节点图保持可导出

- **最简单可靠的路径**：Principled BSDF 直接接常量因子（Base Color / Metallic / Roughness / Emission），必要时只接图片贴图（Base Color、Normal、Roughness/Metallic 等）。
- **避免在导出路径上依赖**：程序化 Noise/Voronoi/Wave/ColorRamp 链、复杂 Mix 节点、Bump（glTF 不直接带 Bump；要法线细节需 Normal Map 图片）、Cycles 专属节点、驱动/脚本节点。
- **需要保留程序化外观时**：把程序化结果烘焙为图片，再接入 Principled；或者接受 GLB 只保留基础因子（在交付说明中明确“`.blend` 有程序化细节，GLB 为素色版本”）。
- **不要在同材质里堆无意义节点**：节点越复杂，导出结果越难预测；把复杂效果留给 `.blend`/外部渲染管线时，保持 GLB 路径干净。

### 2.3 贴图规范与预算

| 项目 | 建议 |
| --- | --- |
| 来源 | 只用项目内或用户提供的本地文件；不下载外链；不放未授权标志/可读文字/真实人脸 |
| 色彩空间 | Base Color、Emissive：sRGB；Roughness、Metallic、Normal、Occlusion 等数据图：Non-Color |
| 分辨率 | 按最终使用尺寸定：小件/远景不必 4K；一张 2K 贴图在 GLB 里也是实打实的字节；优先把预算给主视觉面 |
| 通道 | glTF 常见做法是把 Occlusion/Roughness/Metallic 打包进一张 ORM（R/G/B 对应）；需确认导出器的通道映射，避免把 sRGB 图当数据图 |
| 接缝/平铺 | 显式 UV 与一致的 texel density；平铺纹理注意重复感；接缝放在结构线/背面 |
| 缺失/外链 | `meshAudit` 报告缺失图片；外链在交接/分发时会断，必须改为项目内文件 |
| 体积 | 大贴图/HDRI 可能让 GLB 非常大（`binBytes`）；交付前看文件大小与 `binBytes`，必要时降采样/压缩 |

### 2.4 烘焙路径（需要 GLB 带程序化细节时）

插件**不会自动烘焙**程序化节点，也不会把 Cycles 节点图转成贴图。如果交付要求 GLB 保留程序化纹理/凹凸/边缘磨损等效果，需要把烘焙作为项目内显式、可复现的步骤：

1. 给相关网格准备不重叠的 UV（或可接受的平铺布局）；
2. 创建目标图片（Base Color 用 sRGB，粗糙度/法线等用 Non-Color），在节点树里建立 Image Texture 节点并选为烘焙目标；
3. 用 Blender 的烘焙功能（通常用 Cycles 引擎；需在脚本/管线中显式设置引擎、采样、烘焙类型与目标对象）逐通道烘焙；
4. 把烘焙结果图片接入 Principled；确认文件在项目内并列入 `plan.buildInputs`（若由 `build.py` 读取）；
5. 重新 build/export，核对 `glbReadback.imageCount`/`textureCount`/`binBytes`，并在目标查看器确认颜色与法线方向。

注意：headless 烘焙会显著增加构建时间与复杂度，也可能受本机 Blender 引擎/设备限制；若只是插件 QA/lookdev 展示，通常不需要烘焙，直接接受 GLB 的简化材质并如实说明即可。不要为了“看起来高级”把不可复现的烘焙结果手工粘进交付物。

### 2.5 材质整理清单

- 材质按真实材料/表面处理命名并复用；同色不同粗糙度不要混用；确认每个材质槽都被使用；
- 确认 `diffuse_color` 与 Principled Base Color 一致（Workbench 预览用），并检查 EEVEE/lookdev 观感；
- 确认无缺失图片、无外部绝对路径依赖、无未授权内容；
- 记录任何 GLB 与 `.blend` 的材质差异（程序化、扩展、透明等）；
- 如果使用本地 HDRI 只作 lookdev 参考，它不属于交付资产；记录来源、路径与许可，不要误当作 GLB 材质或证据。

## 3. 灯光、相机与渲染设置：明确由谁负责

### 3.1 插件工具实际提供的控制

- `build`/`render`：`views`（`front`/`right`/`back`/`left`/`top`/`iso`/`iso_back`/`refcam`）、`engine`（`workbench`/`eevee`）、`size`（256–2048 方形）、`lookdev`、`lookdev_hdri`（本地路径）、`qa_style`（`clay`/`wire`，强制 Workbench，不能与 lookdev 同用）、`auto_render`、`basename`（仅导出）；
- 没有任意相机机位、灯光面板、采样/分辨率/色彩管理/曝光参数、景深/运动模糊或成片输出路径的公开参数；
- QA 相机由插件自动创建并复位；`refcam` 来自 `plan.camera` 的显式估计（位置、注视点、焦距、置信度）；你自建的相机对象不会改变 QA 视图；
- EEVEE 预览会把色彩管理固定为 AgX + Medium High Contrast、曝光 0、gamma 1、32 TAA 采样、方形 8-bit PNG（设置失败时回退并产生 warning）；Workbench 用 Standard；
- `lookdev: true` 临时生成三点面光 + 中性世界/地面，渲染期间隐藏场景自有灯光/世界，结束后恢复/移除，不写入 `.blend`；场景无灯光/世界时，普通 EEVEE 预览也会临时补三点日光/深蓝灰世界；
- GLB 不导出灯光与相机；`.blend` 会保存你在 `build.py` 中创建的灯光/世界/相机。

### 3.2 自建场景灯光的边界

- 若希望预览与 `.blend` 打开后都用同一套灯光：在 `build.py` 里创建 WORLD 与 LIGHT 对象；用 `engine: "eevee"`、`lookdev: false` 渲染（或直接把 `lookdev` 当作独立的看效果步骤）；
- 若想使用临时棚拍：`lookdev: true`（可加本地 `lookdev_hdri`），不要期待它体现场景自有灯光；
- 灯光/世界参数与对象纳入 `build.py` 与 `plan.buildInputs`（若由 JSON 读取），保证可复现；灯光/相机命名清晰，方便交接；
- 由于 GLB 不含灯光，若交付需要“标准打光图”，它是渲染产物而不是 GLB 资产属性；在交付说明中写清图片由哪个管线、哪套设置生成。

### 3.3 外部 hero/成片管线（可选）

当插件预览无法满足成片需求（自定义机位、景深、合成、特定分辨率/采样、额外渲染器）时，可以另建项目内可复现的渲染流程，但要：

- 固定并记录关键设置：Blender 版本、渲染引擎、相机参数、镜头、色彩管理、曝光、分辨率、采样/降噪、输出路径与文件名、所需素材；
- 不要手改 `scene.blend` 后保存为交付；可在 `build.py` 生成的场景基础上由独立脚本读取并输出成片，或把渲染设置全部写进可复现脚本；
- 明确区分成片与插件 QA/lookdev 图；不要把 hero 图当作参考一致性证据或交回 `compare` 冒充证据；
- 交付中若包含成片，将其放在清晰的目录并在 `REPORT`/交付说明中注明是外部管线产物、哪些设置与插件预览不同。

## 4. 可复现与证据衔接

- 最终 `scene.blend` 必须来自最后一次成功 build；改 `build.py` 后不要直接导出旧场景；
- 贴图、HDRI、参数 JSON 若被 `build.py` 读取，列入 `plan.buildInputs`，否则证据锁不覆盖它们，改了也不会触发 stale；
- 参考媒体在 `references/` 中，属于输入证据，不嵌入 GLB；交付报告会说明参考未嵌入；未经用户许可不要分发参考素材；
- lookdev HDRI 若只用于临时看效果，不属于被锁证据；若它影响交付成片/材质烘焙结果，则应按项目输入管理并记录来源/许可；
- 可选：把最终稳定下来的 build → compare/render → export 流程保存为 `review-preset.json` 或可复制的 `review-recipe.json`，先用 `dry_run: true` 检查，再执行；它帮助交接与复现，但不替代人工视觉判断；
- 任何被锁文件（plan、build.py、buildInputs、场景、渲染、对比等）变化后，旧对比/旧 critic 会过期，需要重建/重渲/重比并重新导出。

## 5. 渲染与材质生产自检

- [ ] 场景命名/集合/单位/坐标/清理完成，临时对象与未使用资源已处理；
- [ ] 材质走可导出路径：Principled 因子 + 图片贴图/明确接受程序化不进入 GLB；无缺失贴图、无外链、无未授权内容；
- [ ] 若 GLB 需要贴图/烘焙，烘焙步骤可复现，图片已接入并通过 `glbReadback` 与目标查看器核对；
- [ ] 灯光/世界/相机在 `build.py` 中可复现；知道 QA、lookdev 与外部成片各自使用什么设置和输出；
- [ ] 已在 Workbench（形体/配色）、EEVEE（材质/场景灯）与 lookdev（中性棚光）下检查；金属/玻璃/清漆在有环境反射下确认；
- [ ] 了解 GLB 不含灯光/相机、不自动烘焙、扩展材质/透明在不同查看器可能不同，并准备交付说明；
- [ ] 影响外观的本地输入已列入 `plan.buildInputs`，证据链完整。

