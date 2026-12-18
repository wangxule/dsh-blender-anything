<p align="center"><img src="assets/icon.svg" width="112" alt="Blender Anything 图标：取景框内的橙色等距方块与播放标记"></p>

<h1 align="center">Blender Anything</h1>

<p align="center"><b>面向 DeepSeek Harness 的参考驱动 Blender 建模。</b><br>把视频、照片，或两者与部分高清静态图的组合交给 DSH；<br>它读证据、写计划、在 Blender 里建模、对比渲染并导出结果。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3fb950" alt="MIT license"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DSH-0.3.0--rc.3-4d6bfe" alt="DeepSeek Harness 0.3"></a>
  <a href="https://www.blender.org/download/"><img src="https://img.shields.io/badge/Blender-5.2-f0a33a?logo=blender&logoColor=white" alt="Blender 5.2"></a>
  <a href="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml"><img src="https://github.com/wangxule/dsh-blender-anything/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

[English](README.md) | 简体中文

> **状态：** 0.7.1 — 可选外部 Sculta 后端评审修复补丁（GPL-3.0-or-later，用户自行安装，绝不随包分发）：取消传播、Windows npm 发现、doctor 探针 cwd、duration 与更严格测试；沿用 0.6.0 的 PTS 感知视频摄取、PBR/调色板 QA、显式 mask、盲评 critic 与 grader、以及 0.5.0 recipe 与参考相机。在 26 站泰山场景中实战验证。已在 Windows 上使用 DSH 0.3.0-rc.3、Blender 5.2.1 LTS 与 Python 3.12 验证。插件是 DSH 宿主 bundle（四个工具 + 一个随包 skill），不含 GUI 面板，也没有网络客户端。已向社区目录提交：[awesome-dsh-plugin PR #24208](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/24208)（待评审）。

## 你得到什么

| | |
| --- | --- |
| **尊重分辨率的参考摄取** | 抽取带时间码的视频帧与联系表（ffmpeg 优先，OpenCV 兜底），索引所有图片；每张高清静态图生成四张重叠细节裁切；检测近似重复图片；写出 manifest 与可读的证据台账。单遍 ffmpeg 抽取并记录真实 source PTS 与 VFR 警告；可选 `include_edges` 加入首尾帧，可选 `measurement_grid` 生成 100px 坐标网格。 |
| **先于几何的证据化计划** | 记录看到了什么、真实比例从何而来、哪些部件是 `measured` / `estimated` / `guessed`；校验让证据引用与米制向量保持诚实。 |
| **可复现的 Blender 构建** | DSH agent 写 `build.py`；插件在后台 Blender 中从空场景执行，保存 `scene.blend`，统计场景并自动取景渲染预览。不需要 GUI 桥接或 Blender addon。 |
| **先过 Mesh QA 再谈美观** | 每次 build 用 bmesh 对求值后的网格做只读体检：non-manifold 边、退化面、孤立顶点、非有限坐标、负缩放、缺失/空材质槽、闭合网格法线内翻。开口曲面的边界边只记录、不判失败。`status` 增加 `meshAudit` 检查项和弱 plan↔bounds 对账。另有独立的 `qualityAudit` 提示空场景、无材质、异常面数与非法边界。 |
| **模型就绪后的 Lookdev** | 给 `build`/`render` 传 `lookdev: true`（或设 `renderLookdev`）得到临时影棚预览：按物体尺寸缩放的 3 盏面光源、中性地面与世界、EEVEE + AgX。只在本次渲染中隐藏场景灯光/世界，所有临时对象渲染后移除，`scene.blend` 不被改写。请在 QA 循环后使用——这是观感预览，不是证据。可选 `lookdev_hdri` 使用本地 HDRI 环境光（不联网）；可选 `qa_style: "clay" | "wire"` 渲染素模/线框 QA，`references/pbr-values.md` 提供 PBR 起始值。 |
| **可复现的操作轨迹** | 每个会改状态的工具调用会追加到 `project.json.timeline`；每次 build 保留 `runs/<runId>/build.py` 与 SHA-256；`build.py` 在最近一次成功构建后被改动时，`status` 会给出过期警告。项目本地 `.build.lock`（O_EXCL，超过 2× timeout 才回收）让并发 build 返回 `BUILD_BUSY`，不互相踩踏。 |
| **对比，而不是凭感觉** | 用参考 id、编号配对与像素诊断生成并排的参考/渲染对比图。当图像边框是均匀背景时，还会给出 bbox 归一化轮廓 IoU、边界距离与绿/粉缺多叠图（仅形状诊断，不是准确率）。历史迭代与对比图都会保留。每侧可给 `referenceMask` / `renderMask` 显式 mask 覆盖自动轮廓估计。 |
| **可复制 recipe 与参考相机** | `review-recipe.json` 可复制到另一个项目，以同样的 `dry_run` / `stopOnError` 语义回放；允许的可选步骤含 `build`。`plan.camera`（`position_m`、`look_at_m`、`focal_length_mm`、`sensor_width_mm?`、`confidence`、`source`）启用透视 `refcam` 视角。相机是显式估计、不自动标定，也不声称同机位精度。 |
| **预设、验收与缺陷台账** | `review-preset.json` 保存本项目确定性的 `compare` / `render_views` / `export` 步骤；`dry_run` 只返回计划与缺失前提、不写文件，`stopOnError` 默认开启。`review action=status` 从时间线派生 6 项验收检查（plan、build 与脚本匹配、Mesh QA、build 后 review、review 后 export、GLB 回读）——只是流程证据，不是质量分。`review action=ledger` 把带证据的 P0–P3 缺陷记入 `reviews/iterations.json`，并在连续两轮 open P0/P1 无进展时给出停止建议。 |
| **盲评、调色板与 relative-only grader** | `review action=palette` 从参考图采样 sRGB 中位色并给出 sRGB→linear 与 plan 证据建议（不改 plan）。`critic_prepare` 生成只含参考/渲染图、rubric 与哈希的不可变 packet；`critic_record` 校验独立评审的 P0–P3 结论。`grade` 默认算 SSIM，LPIPS/CLIP 仅在已安装时尝试（否则 soft-skip）；只做同一 pair 跨轮相对比较，无及格线。 |
| **可选外部 Sculta 后端（GPL，opt-in）** | 用户自行安装 Sculta 后，`blender_anything_run {action: "sculta", script: "sculta/main.sculta"}` 可运行项目内脚本（严格布尔）并校验 GLB/PNG/SVG 输出。Sculta 不随包、不下载、非必需；产物留在 `sculta/runs/<runId>/`，不改变默认 acceptance 与 deliverables。 |
| **外部输入出处** | `plan.reconstruction` 记录外部 mesh、点云、depth 或相机求解的 kind、source、confidence、license、files。`docs/external-tools.md` 说明边界；可选 Khronos glTF-Validator 包装器缺依赖时 soft-skip。 |
| **明确写出局限的交付物** | 导出 `<slug>.blend`、`<slug>.glb`、`manifest.json` 与 `REPORT.md`，其中包含计划、场景统计、警告与不确定项。导出后回读 GLB 结构（glTF 版本、scene/node/mesh/primitive、索引三角形、材质与二进制负载）；数量与 build stats 不符时会警告。 |

```mermaid
flowchart LR
  V[视频 / 图片 / 高清静帧] --> I[blender_anything_ingest]
  I --> R[带标注联系表、视频帧、细节裁切]
  R --> M[DSH 用 read_image 读取]
  M --> P[blender_anything_plan]
  P --> B[无头 Blender 执行 build.py]
  B --> Q[blender_anything_review compare]
  Q --> M
  B --> E[blender_anything_run export]
```

完整步骤见[使用指南](docs/usage.md)，模块关系见[架构文档](docs/architecture.md)。随包 `blender-anything` skill 带有 agent 逐步遵循的方法。

## 快速开始

### 环境要求

- **DSH 0.3.0-rc.3 或更高（0.3.x）**（`engines.dsh: >=0.3.0-rc.3 <0.4.0-0`）。
- **Blender 5.2.x** — 以 5.2.1 LTS 测试；Blender 4.x 未验证。
- **Python 3.10+**，带 `Pillow`、`NumPy`。
- **视频：** **ffmpeg**（优先；建议同时装 **ffprobe** 以获得精确元数据），或可选的 `opencv-python-headless` 兜底。只有图片时两者都不需要。
- **可选：** [dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin)（交互式 GUI Blender 工作流）。Blender Anything 独立运行、不依赖它；两者可在同一 profile 共存。

视频解码优先使用 ffmpeg。把 `ffmpeg`（以及建议的 `ffprobe`）加入 PATH，或设置 `FFMPEG_PATH` / `FFPROBE_PATH`（也可用配置中的 `ffmpegPath` / `ffprobePath`）。找不到 ffmpeg 时，`auto` 会回退到 OpenCV。

```sh
python -m pip install pillow numpy
# 可选：没有 ffmpeg 时用 OpenCV 兜底
python -m pip install opencv-python-headless
```

### 安装插件

在 DSH 的 **Plugins → Add plugin** 中安装 GitHub Release 预构建 tarball，或在 CLI/Web profile 运行：

```sh
dsh plugin --profile <profile> add https://github.com/wangxule/dsh-blender-anything/releases/download/v0.7.1/dsh-blender-anything-0.7.1.tgz
```

也可以直接从仓库源码安装（插件是纯 ESM JavaScript，无构建步骤）：

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
dsh plugin --profile <profile> add ./dsh-blender-anything
```

在 DSH Desktop 的 **Plugins → Add plugin** 里提供 release tarball 或仓库 URL。启用后，新会话会获得 `blender-anything` skill 与四个 `blender_anything_*` 工具。更新本地 checkout 后重新启用 bundle 行，让宿主重新组合。在当前仓库的开发环境里，也可以用宿主的 `plugin_manager` 安装同样的绝对目录。

先检查环境：

```text
blender_anything_run { action: "doctor" }
```

`doctor` 报告 Blender、Python、Pillow、NumPy、ffmpeg 与 ffprobe（含版本）、OpenCV 兜底以及随包脚本。只有必需检查全过时 `ok` 才为 `true`；视频会报告实际生效的后端。

### 给它参考素材

在提示中附上或指出文件，说明项目目录，并给出你确知的真实尺寸：

> 用 `D:/refs/nook01` 里的四张高清静帧和 `orbit.mp4` 在 Blender 里建这盏台灯。底座直径 176 mm。项目目录用 `D:/work/nook-lamp`，和参考图对比后导出 GLB。

或者视频 + 高清细节图的混合输入：

> 用 `chair.mp4` 和两张高清细节图重建这把椅子。座面宽 480 mm。项目目录 `D:/work/chair`。告诉我哪些是量出来的、哪些是估计或猜测的，并给我看对比图。

agent 会调用 `blender_anything_ingest`，用 `read_image` 看生成的联系表，写证据计划，写 `build.py`，对照对比图迭代，最后导出。你可以随时用 `blender_anything_review {action: "status", project_dir}` 查看项目状态与下一步缺口。

## 四个工具

| 工具 | 作用 |
| --- | --- |
| `blender_anything_ingest` | 由图片和/或视频创建或扩展项目：抽视频关键帧、联系表、高清细节裁切；检测重复图片；写 `references/reference.json` 与 `EVIDENCE.md`。 |
| `blender_anything_plan` | `action: "save"` 校验证据计划并写 `plan.json` + `plan.md`；`action: "get"` 读取并重新校验。 |
| `blender_anything_run` | `action: "doctor"` 检查环境；`"build"` 在后台 Blender 执行 `build.py` 并渲染预览；`"render"` 重新渲染；`"export"` 写 `.blend`、`.glb`、`manifest.json` 与 `REPORT.md`。`build` 与 `render` 接受 `engine`（`"workbench"` 或 `"eevee"`，默认取配置）；EEVEE 预览使用场景材质、纹理、world 与灯光。 |
| `blender_anything_review` | `action: "compare"` 由 `pairs` 生成参考/渲染对比图（不传则只生成渲染 gallery）；`action: "status"` 返回清单、acceptance 与下一缺失步骤；`action: "preset"` 对 `review-preset.json` 做 dry-run / 保存 / 执行；`action: "recipe"` 对可复制的 `review-recipe.json`（可选 build）做同样操作；`action: "ledger"` 记录一轮 P0–P3 缺陷与证据。 |

每个工具返回结构化结果：`ok`、`summary`，可选 `warnings` 与 `nextSteps`。Blender 构建或导出失败会以 `ok: false` + 日志路径与尾部返回，而不是抛异常。字段与计划格式见[工具参考](skills/blender-anything/references/tool-reference.md)与[计划指南](skills/blender-anything/references/plan-and-evidence.md)。

## 台灯示例

仓库带有原创、完全程序化生成的参考包 [`examples/desk-lamp`](examples/desk-lamp)：**NOOK 01** 圆顶台灯的四张 1600 px 静帧（主视角、正面、左侧轮廓、后右 3/4）和一段 4 秒 360° 环绕视频。参考包、truth 场景与渲染均为 MIT 许可，仅由代码创作，不含第三方贴图、模型或 HDRI。

![台灯示例产生的参考/渲染对比图](assets/screenshots/02-compare-sheet.jpg)

*工作流生成的对比图：左边是参考（或细节裁切），右边是 Blender 预览。报告里的像素统计只是粗略诊断，不是准确率评分。*

- [`examples/desk-lamp/BRIEF.md`](examples/desk-lamp/BRIEF.md) — 参考说明、尺寸、机位与验收点。
- [`examples/desk-lamp/reference`](examples/desk-lamp/reference) 与 [`examples/desk-lamp/video`](examples/desk-lamp/video) — 提供给 agent 的输入。
- [`examples/desk-lamp/solution`](examples/desk-lamp/solution) — 示例 plan 与构建脚本。
- [`examples/desk-lamp/truth`](examples/desk-lamp/truth) — 生成参考包的源 Blender 场景与渲染脚本（只用于对照，不要当作参考提前交给建模 agent）。

用一条命令在临时项目上跑完整流程：

```sh
npm run test:e2e
```

## 配置

所有字段都可选；写在 profile 的 cordis patch 的 bundle 配置行中（或宿主提供的插件配置界面）。

| 字段 | 默认 | 用途 |
| --- | --- | --- |
| `blenderPath` | 空 → 自动 | 显式 Blender 可执行文件路径。环境变量：`BLENDER_ANYTHING_BLENDER` / `BLENDER_PATH`。 |
| `pythonPath` | 空 → 自动 | 显式 Python 3.10+ 解释器。环境变量：`BLENDER_ANYTHING_PYTHON` / `PYTHON`。 |
| `ffmpegPath` | 空 → 自动 | 显式 ffmpeg 可执行文件。环境变量：`FFMPEG_PATH` 或 `BLENDER_ANYTHING_FFMPEG`。 |
| `ffprobePath` | 空 → 自动 | 显式 ffprobe 可执行文件；ffmpeg 元数据回退时可选。环境变量：`FFPROBE_PATH` 或 `BLENDER_ANYTHING_FFPROBE`。 |
| `scultaPath` | 空 → 自动 | 可选外部 Sculta CLI 路径（GPL-3.0-or-later；不随包）。环境变量 `SCULTA_PATH`，也会搜 PATH；`BA_SCULTA_DISABLE=1` 强制关闭。 |
| `scultaTimeoutSeconds` | `120` | 单次可选 `action=sculta` 超时（10–3600 秒）。 |
| `videoBackend` | `auto` | 视频解码器：`auto`（ffmpeg 优先，OpenCV 兜底）、`ffmpeg` 或 `opencv`。 |
| `videoSampleFps` | `1` | `maxVideoFrames` 封顶前的每秒目标采样帧数（0.1–30）；短片可调高以增加采样密度。 |
| `maxVideoFrames` | `12` | 每个视频最多抽取的关键帧数（1–60）。 |
| `highResolutionMinEdge` | `1600` | 判定高清并生成细节裁切的长边像素阈值。 |
| `blenderTimeoutSeconds` | `480` | 单次构建或渲染超时。 |
| `renderSize` | `800` | 方形预览像素尺寸（256–2048）。 |
| `renderViews` | `front, right, back, iso` | 默认视角；另支持 `left`、`top`、`iso_back`、`refcam`（需要 `plan.camera`）。 |
| `renderEngine` | `workbench` | 预览引擎：`workbench`（材质视口色）或 `eevee`（场景材质、纹理、world 与灯光；缺灯/缺 world 时临时补齐）。 |

```yaml
- id: dsh-blender-anything
  name: dsh-blender-anything
  config:
    blenderPath: 'D:\\tool\\Blender 5.2\\blender.exe'
    renderSize: 800
```

非法配置会在 bundle 加载时明确报错。空路径按环境变量、PATH、项目 `.venv` 与常见 Windows/macOS/Linux 安装位置自动发现；ffmpeg 还遵循 `FFMPEG_PATH` / `FFPROBE_PATH`，配置了不存在的路径会在 doctor/ingest 明确报错。
`renderEngine` 是 `build` 与 `render` 的默认引擎；给 `blender_anything_run` 传 `engine` 可对单次调用覆盖。`blender_anything_ingest` 可用 `max_video_frames`（1–60）与 `video_sample_fps`（0.1–30）单次覆盖 `maxVideoFrames` 与 `videoSampleFps`。`videoBackend` 选择视频解码器；每个视频源记录实际使用的后端。会改状态的操作会写入 `project.json.timeline`；`review action=status` 返回最近事件与 build 脚本 hash 对比。

## 它不是

- **不是摄影测量，也不是相机求解器。** 由 DSH 模型读图并写构建脚本；工作流不做相机位姿求解或从像素重建曲面。
- **不是一键生成，也不保证精确。** 它是一套有纪律的流程：摄取、读图、计划、构建、对比、修正。背面、内部与看不到的接缝是猜测，应如实标注。它更适合家具、台灯、硬表面物体、房间与建筑立面，而不是树叶、水、烟、人群或细布料。
- **不是 GUI 桥接。** 没有 addon，也没有视口串流。预览是自动取景的正交图——默认 Workbench，也可用 `renderEngine: eevee` / `engine: "eevee"` 走 EEVEE——不匹配参考相机。需要交互式 GUI 时使用可选的 `dsh-blender-plugin`。
- **没有遥测，也没有网络客户端。** 参考素材留在项目中；当前 DSH 模型通过 `read_image` 读取生成的图像。构建脚本是任意本地 Python，会以你的用户权限运行；请像审查任何生成代码一样审查它。

## 项目产物

```text
<project_dir>/
  references/         reference.json, EVIDENCE.md, contact-sheets/, frames/, closeups/
  plan.json, plan.md  有证据的计划
  build.py            可复现的 bpy 构建脚本
  scene.blend         最近一次成功构建
  renders/iter-NN/    预览 PNG + report.json
  reviews/            compare-NN.jpg/.json, render-sheet-NN.jpg/.json
  runs/<runId>/       build/render/export 日志 + summary.json；build.py 快照 + 脚本 hash
  deliverables/       <slug>.blend, <slug>.glb, manifest.json, REPORT.md
```

## 文档

- [使用指南](docs/usage.md) — 安装、配置、完整流程、排障。
- [架构](docs/architecture.md) — 模块、DSH 集成、数据流、安全边界。
- [后续开发计划（0.3+）](docs/development-plan.md) — FFmpeg/`blender-anything` 对照、`dsh-blender-studio` 采纳/暂缓判断，以及更写实建模的路线图。
- [外部重建与相机求解输入](docs/external-tools.md) — 外部派生资产进入 plan 的出处规则、工具/许可说明与可选 glTF 验证脚本。
- [先行研究](docs/prior-art.md) — 从 blender-anything 与 dsh-blender-plugin 学到的机制与教训。
- [市场投稿说明](docs/market-submission.md) — dsh-market / awesome-dsh-plugin 收录清单与 PR 文案。
- `skills/blender-anything/` — 随包 skill 与参考（[计划/证据](skills/blender-anything/references/plan-and-evidence.md)、[构建指南](skills/blender-anything/references/build-guide.md)、[复查清单](skills/blender-anything/references/review-checklist.md)、[工具参考](skills/blender-anything/references/tool-reference.md)、[PBR 取值 / QA](skills/blender-anything/references/pbr-values.md)、[可选 Sculta](skills/blender-anything/references/sculta-optional.md)）。
- [技能集成评估](docs/skill-integration-plan.md) — 六个 3D 技能的取舍与已接受的可选外部 Sculta 边界。
- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [更新日志](CHANGELOG.md) · [许可证](LICENSE) · [NOTICE](NOTICE)。

## 开发

```sh
npm ci
npm test           # Node 单元测试 + Python 媒体、对比与 Blender 测试（无 Blender 时跳过 Blender 测试）
npm run test:e2e   # 台灯示例的完整 ingest → plan → build → compare → export
npm run validate   # 校验包 manifest、bundle patch、locale、详情图、图标、skill 与必需文件
npm run optional:gltf -- <file.glb>   # 可选 Khronos glTF-Validator；未安装时 soft-skip
npm run optional:sculta -- --smoke     # 可选 Sculta spike；SCULTA_PATH 缺失时 soft-skip
```

开发需要 Node 24；运行时只用 DSH 宿主模块与 Node 内置模块。插件源码是纯 ESM，无需编译。Python 测试使用 Pillow 与 NumPy；用 OpenCV 生成视频夹具并覆盖 ffmpeg 与 OpenCV 两种解码（缺少 ffmpeg 时跳过 ffmpeg 专用测试）；Blender 测试需要真实 Blender 5.2 可执行文件（`BLENDER_PATH`）。

## 致谢与许可证

Blender Anything 使用 MIT 许可证，不是 fork。工作流受到 [blender-anything](https://github.com/TiElixir/blender-anything)（MIT）、[dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin)（BSD-3-Clause）的 DSH 集成实践，以及 [dsh-blender-studio](https://github.com/STARDUSTLC666/dsh-blender-studio)（MIT）的设计思路启发；未包含这些项目的源代码。详见 [NOTICE](NOTICE) 与 [docs/prior-art.md](docs/prior-art.md)。

Blender 是 Blender Foundation 的商标。本项目与 Blender Foundation 无关联，也未获其背书。
