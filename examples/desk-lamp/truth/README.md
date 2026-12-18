# truth/ — NOOK 01 的生成真值与复现脚本

本目录是 `examples/desk-lamp` 参考素材包的 **ground truth**，用于事后对照评测，不要作为建模输入提前交给建模方。

## 文件

| 文件 | 作用 |
| --- | --- |
| `nook01_truth.blend` | 完整 truth 场景（Blender 5.2.1 LTS）：`LAMP` / `STUDIO` / `LIGHTS` / `CAMERAS` 四个集合，材质、灯光 rig、5 个相机 |
| `build_desk_lamp.py` | 程序化重建场景：运行后重新写出 `.blend`、`measurements.json`、`views.json` |
| `render_stills.py` | 读取 `views.json`，从 `.blend` 渲染 4 张 1600 px 静帧（Cycles） |
| `render_orbit.py` | 读取 `views.json`，渲染 96 帧 360° 环绕（EEVEE，相机 + 灯光 rig 同步旋转） |
| `encode_orbit.py` | OpenCV：帧 → `../video/nook01_orbit.mp4`（mp4v）+ 海报帧 |
| `make_contact_sheet.py` | Pillow：4 张静帧 → `../reference/contact_sheet.jpg` |
| `views.json` | 机位表（az/el/dist/lens/分辨率）与环绕参数；渲染脚本读它 |
| `measurements.json` | 实测包围盒（含/不含线缆）、顶点/面数、材质列表、设计尺寸（mm） |

## 复现（在 `examples/desk-lamp` 目录下）

```bash
# 1) 重建 truth 场景（约 3 s）
"C:/path/to/blender.exe" -b --factory-startup --python truth/build_desk_lamp.py

# 2) 静帧（Cycles CPU；本机 4 张约 5 min）
"C:/path/to/blender.exe" -b truth/nook01_truth.blend --python truth/render_stills.py
#    只渲染某一张： -- --only 01_hero_three_quarter
#    低清预览：      -- --preview   → work/preview_*.png

# 3) 环绕帧（EEVEE，1280×720×96 帧；本机首次约 50 s 着色器编译，随后约 2.5 s/帧）
"C:/path/to/blender.exe" -b truth/nook01_truth.blend --python truth/render_orbit.py
#    测试少量帧： -- --start 0 --end 8 --tag test
#    用 Cycles：  -- --engine cycles --samples 16

# 4) 编码 mp4 + poster，以及 contact sheet（系统 Python，需 cv2 / PIL）
python truth/encode_orbit.py
python truth/make_contact_sheet.py
```

本机实际使用：Blender 5.2.1 LTS、Python 3.12.10、opencv-python 5.1.0、Pillow 12.2.0、numpy 2.5.5。

## 场景结构要点

- `LAMP/HEAD_PIVOT` 是空物体，位于 (0, 0, 0.230 m)，rotation_euler.x = −12°；灯罩子件
  `shade_shell`、`shade_lining`、`shade_rim`、`shade_diffuser`、`shade_top_button` 都是它的子对象（局部坐标系以球心/支点为原点，局部 z=0 为罩口平面）。
- 灯体其余对象：`base`、`stem`、`stem_ball_joint`、`knob`、`knob_bezel`、`knob_pointer`、`power_cable`（曲线）、`cable_grommet`。
- `LIGHTS/LIGHT_RIG` 是空物体，`LIGHT_Key / LIGHT_Fill / LIGHT_Rim / LIGHT_Backdrop` 都是其子对象，并用 Track To 约束指向 `LIGHT_TARGET`（或 `BACKDROP_TARGET`）。渲染时设 `rig.rotation_euler.z = radians(az)` 让布光随相机方位一起转。
- 相机：`CAM_01_Hero`、`CAM_02_Front`、`CAM_03_LeftProfile`、`CAM_04_RearThreeQuarter`、`CAM_Orbit`，位置由 `views.json` 给出。
- `STUDIO/studio_cyclorama` 是无缝暖灰棚（地面 r=2.0 m，弧面到 r=2.9 m 墙，高 3.2 m），面法线朝内。
- 颜色管理：AgX，`AgX - Medium High Contrast`，曝光 −0.95；分辨率与采样见 `views.json` 与各渲染脚本。

## 备注

- `work/` 是临时目录（被仓库 `.gitignore` 中的 `examples/**/work/` 忽略），用于放预览、环绕 PNG 帧等，不属于交付物。
- 静帧的 Cycles 渲染与视频的 EEVEE 渲染来自同一个 truth 场景；EEVEE 观感对比度略高，属预期差异。
- 生成内容为原创，许可 MIT（同仓库）。
