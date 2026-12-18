# NOOK 01 圆顶台灯 — 原创参考素材包

为 `dsh-blender-anything` 的「参考驱动建模」示例准备的原创参考素材：4 张 1600 px 高清多角度静帧、1 段 360° 环绕 mp4、以及用于之后对照的 truth 场景。

全部几何、材质、灯光、静帧、视频与文档均由 `truth/build_desk_lamp.py` 程序化生成，**不含任何第三方图片、模型、HDRI、纹理或字体素材**。

![contact sheet](reference/contact_sheet.jpg)

## 1. 文件清单

| 文件 | 规格 | 内容 |
| --- | --- | --- |
| `reference/nook01_01_hero_three_quarter.png` | 1600 × 1200 PNG | 前左 3/4 主视角（az −32°，el 9°，55 mm） |
| `reference/nook01_02_front.png` | 1600 × 1600 PNG | 正面（az 0°，el 5°，60 mm），可见灯罩下沿发光面 |
| `reference/nook01_03_left_profile.png` | 1600 × 1600 PNG | 左侧轮廓（az −90°，el 5°，60 mm），可见 12° 灯罩前倾 |
| `reference/nook01_04_rear_three_quarter.png` | 1600 × 1200 PNG | 后右 3/4 俯视（az +145°，el 16°，55 mm），可见顶钮、球关节与出线 |
| `reference/contact_sheet.jpg` | 2400 × 1892 JPG | 4 张静帧的索引拼图 |
| `video/nook01_orbit.mp4` | 1280 × 720，24 fps，96 帧，**4.0 s**（mp4v / MPEG-4 Part 2，OpenCV 编码） | 360° 环绕视频（az 0→360°，el 9°，50 mm） |
| `video/nook01_orbit_poster.jpg` | 1280 × 720 JPG | 视频封面帧（第 84 帧，az 315°） |
| `truth/nook01_truth.blend` | Blender 5.2.1 LTS | truth 场景：模型、材质、摄影棚、灯光 rig、5 个机位 |
| `truth/build_desk_lamp.py` | Python | 从零重建 truth 场景，写出 .blend / measurements.json / views.json |
| `truth/render_stills.py` | Python | 4 张静帧的 Cycles 渲染脚本（读取 views.json） |
| `truth/render_orbit.py` | Python | 环绕帧 EEVEE 渲染脚本（相机 + 灯光 rig 同步旋转） |
| `truth/encode_orbit.py` | Python（OpenCV） | PNG 帧 → mp4，并导出海报帧 |
| `truth/make_contact_sheet.py` | Python（Pillow） | 由 4 张静帧合成 contact_sheet.jpg |
| `truth/views.json` | JSON | 机位与环绕参数（渲染脚本的唯一参数来源） |
| `truth/measurements.json` | JSON | 实测包围盒、顶点/面数、材质列表与设计尺寸（mm） |
| `truth/README.md` | Markdown | truth 目录说明与复现命令 |

> 参考任务请只使用 `reference/` 与 `video/`；`truth/` 是事后对照用的 ground truth，不要提前透露给建模方。

## 2. 参考对象

**NOOK 01** 是一盏原创的圆顶台灯（dome desk lamp），由 6 类设计元素组成：

1. **底座** — 暖象牙白陶瓷圆盘，Ø176 × 22 mm，上下边缘 R5 圆角。
2. **黄铜灯柱** — 底部法兰（最大 Ø58 mm）→ 细长锥形灯杆（Ø27 → Ø22 mm）→ z≈200 mm 处一圈环状凸筋 → 顶部外扩的球座（z=220 mm，Ø34.4 mm）。
3. **黄铜球关节** — Ø40 mm 球体，球心 (0, 0, 230 mm)；灯罩整体以此为支点绕 X 轴**向前倾斜 12°**（前缘抬高、后缘压低），开口朝前下方。
4. **深青绿色搪瓷灯罩** — 旋转椭球面：口沿半径 110 mm（Ø220）、罩高 80 mm；口沿一圈黄铜滚边（torus 中心圆 Ø215、管径 Ø8.4）；顶部 Ø40 mm 黄铜按钮；罩内暖白衬里 + Ø210 mm 乳白发光漫射碟（中心下沉 3 mm）。
5. **调光旋钮** — 底座上右前方 Ø30 mm 黄铜旋钮（中心 x=+30, y=−47.5 mm，顶面 z=31.5 mm），底部一圈黄铜圈，顶部一条奶油白指示线（6.4 × 1.3 mm）。
6. **电源线** — 底座正后方黄铜出线环（中心 (0, +87.2, 11.0)）引出一条 Ø7.6 mm 深炭色编织线，沿地面向右后方 S 形延伸约 80 cm 后出画。

**场景与光照**：无缝暖灰摄影棚（cyclorama：地面 r=2.0 m，弧面过渡到 r=2.9 m 的墙）；3 盏面光（主光、补光、轮廓光）+ 1 盏背景洗墙光 + 漫射罩自发光（暖色）。无其他道具。
**环绕视频**：相机与灯光 rig 一起绕 Z 轴旋转 360°，因此各角度布光一致。

## 3. 已知尺寸（mm）

坐标系：**+Z 向上，正面 = −Y，原点在底座圆心、台面 z=0 处**。完整数值见 `truth/measurements.json`。

| 项目 | 数值 |
| --- | --- |
| 总高（含顶部黄铜钮） | **315.6** |
| 灯身包围盒（不含线缆） | 223.4 宽 × 218.7 深 × 315.6 高 |
| 场景包围盒（含线缆） | 734.8 × 671.6 × 315.6 |
| 底座 | Ø176 × 22，上下圆角 R5 |
| 灯罩最大外径 | Ø220（椭球面 rim），黄铜滚边最大 Ø223.4 |
| 灯罩穹顶高度 | 80（旋转椭球，R=110） |
| 灯罩倾角 | **12°**（绕 X 轴；前缘高、后缘低） |
| 倾斜支点 / 球关节球心 | (0, 0, 230)，球 Ø40（z 210–250） |
| 灯罩口沿高度 | 前缘最高点 256.5；后缘最低点 203.5 |
| 漫射罩（乳白发光面） | Ø210 浅碟，局部 z 从 −3（中心）到 +3（边缘） |
| 顶部黄铜按钮 | Ø40，露出罩顶约 6 mm（局部 z 78.5→86） |
| 灯柱 | 底座法兰 Ø58 → 收至 Ø27（z≈46）→ Ø22（z≈190）；环状凸筋 Ø27（z≈198–205）；球座 Ø34.4（z=220） |
| 调光旋钮 | Ø30，中心 (30.0, −47.5)，顶面 z=31.5；底部黄铜圈 Ø35.2；指示线 6.4 × 1.3 × 0.45 |
| 出线环 | 中心 (0, 87.2, 11.0)，torus 大径 Ø15.2 / 管径 Ø4.6，轴向 Y |
| 电源线 | 直径 7.6（bevel 3.8）；起点 (0, 72, 11) → 终点 (620, 560, 4.2)，16 个贝塞尔控制点 |
| 网格 | 12 个 mesh 对象 + 1 条曲线（线缆）；31,317 顶点 / 31,782 面（mesh 部分） |

### 材质（sRGB 参考色）

| 部位 | 材质名 | 基色 | 其他参数 |
| --- | --- | --- | --- |
| 灯罩外壳 | `MAT_Shade_DeepTeal_Enamel` | `#1E4B43` | roughness 0.30，coat 0.55，微弱粗糙度噪声 |
| 黄铜件（灯柱/球关节/滚边/顶钮/旋钮/出线环） | `MAT_Brass_Brushed` | `#C79A58` | metallic 1.0，roughness 0.20–0.36，anisotropic 0.35，细噪声凹凸 |
| 底座 | `MAT_Base_WarmIvory_Ceramic` | `#E7DECD` | roughness 0.36，coat 0.25 |
| 灯罩内衬 | `MAT_Shade_Inner_WarmWhite` | `#EADFCB` | roughness 0.72 |
| 漫射罩 | `MAT_Diffuser_Opal_Warm` | `#F7E8D2` + emission `#FFC27F` | emission strength 12.0 |
| 电源线 | `MAT_Cable_Charcoal_Braided` | `#242322` | roughness 0.62，sheen 0.35，噪声凹凸 |
| 摄影棚 | `MAT_Studio_WarmGrey` | `#CFC9BF` | roughness 0.92，emission 0.18 |

## 4. 机位与拍摄参数

| 静帧 | 相机 | 分辨率 | az | el | 距离 | 焦距 |
| --- | --- | --- | --- | --- | --- | --- |
| 01 hero three-quarter | `CAM_01_Hero` | 1600×1200 | −32° | 9° | 1.02 m | 55 mm |
| 02 front | `CAM_02_Front` | 1600×1600 | 0° | 5° | 0.90 m | 60 mm |
| 03 left profile | `CAM_03_LeftProfile` | 1600×1600 | −90° | 5° | 0.95 m | 60 mm |
| 04 rear three-quarter | `CAM_04_RearThreeQuarter` | 1600×1200 | +145° | 16° | 1.05 m | 55 mm |

方位角 az 以正面（−Y 方向）为 0°，向 +X 一侧为正。所有机位看向目标点 (0, 0, 0.155 m)。环绕相机 `CAM_Orbit`：1280×720，50 mm，el 9°，距离 1.06 m，az 0→360°，24 fps × 96 帧 = 4.0 s。

## 5. 建议的建模验收点

- 整体比例：总高 315.6，灯罩 Ø220 / 底座 Ø176（罩大于座），H/D≈1.43，灯柱细长。
- 灯罩为圆顶椭球，**前高后低倾斜 12°**（正面/左侧轮廓可量：口沿最高 256.5、最低 203.5）。
- 灯罩口沿有黄铜滚边，顶部有 Ø40 黄铜按钮；漫射罩为内凹的乳白发光面。
- 球关节 Ø40 位于 z=230，与球座相接；灯柱底部有外扩法兰、上段有一圈凸筋。
- 底座上右前方有带指示线的黄铜旋钮（中心 30, −47.5），后方有出线环与 Ø7.6 电源线。
- 材质分组：深青绿搪瓷 / 拉丝黄铜 / 象牙白陶瓷 / 暖白内衬 / 发光漫射罩 / 炭色线 / 暖灰棚。
- 逐部件名称与 `truth/nook01_truth.blend` 的 Outliner（集合 `LAMP` / `STUDIO` / `LIGHTS` / `CAMERAS`）一致，可用于对比。

## 6. 生成方式与可复现性

- 工具：**Blender 5.2.1 LTS**（`D:\tool\Blender 5.2\blender.exe`，CPU Cycles / EEVEE），系统 Python 3.12 + `opencv-python` 5.1 + Pillow 12.2。
- 静帧：Cycles CPU，≤40 samples 自适应（阈值 0.05，最少 8 samples），OpenImageDenoise，AgX `Medium High Contrast`，曝光 −0.95。
- 环绕：EEVEE（16 TAA samples，同一 truth 场景 / 材质 / 灯光 rig）；所以视频与 Cycles 静帧相比对比度略高，这是同一场景的两种渲染器差异。视频由 OpenCV `VideoWriter` 以 `mp4v`（MPEG-4 Part 2）编码。
- 脚本不含随机数；噪声纹理由固定参数的程序化 Noise 节点生成。重建场景只需 `truth/build_desk_lamp.py`，不依赖外部资源。

```bash
# 在 examples/desk-lamp 目录下：
blender -b --factory-startup --python truth/build_desk_lamp.py       # 重建 nook01_truth.blend
blender -b truth/nook01_truth.blend --python truth/render_stills.py # 4 张静帧 → reference/
blender -b truth/nook01_truth.blend --python truth/render_orbit.py  # 96 帧 → work/orbit_frames/
python truth/encode_orbit.py                                        # → video/nook01_orbit.mp4 + poster
python truth/make_contact_sheet.py                                  # → reference/contact_sheet.jpg
```

## 7. 许可与原创声明

- **原创**：本目录全部内容（几何、材质、灯光、图片、视频、脚本、文档）由本项目用程序化方式从零创作，未使用任何第三方图片、模型、HDRI、贴图、字体或声音素材。
- **许可**：MIT（与 `dsh-blender-anything` 仓库一致）。`SPDX-License-Identifier: MIT`。可自由用于测试、演示、二次分发。
- 无肖像、无商标；contact sheet 的标注文字由系统 Segoe UI 渲染为像素。
- 生成日期：2026-12-18。