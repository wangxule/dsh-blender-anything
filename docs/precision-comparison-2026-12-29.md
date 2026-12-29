# 高精度建模对比与优化记录 — 2026-12-29

本记录回答两个问题：

1. 本机 `dsh-blender-plugin` 的 Blender 可执行文件缺失（以及随后的 `virtual-gui` 启动超时）如何修复、验证到了哪一步；
2. `dsh-blender-plugin` 与 `dsh-blender-anything` 在高精度、高质量、真实实物还原上的能力差异，当前应该用哪个，以及可以怎样借鉴优化 `dsh-blender-anything`。

实测环境：Windows 11；DSH **0.4.0-rc.1**（Desktop profile）；Blender **5.3.1**（`D:\tool\Blender 5.3\blender.exe`，build `6dba84d904e6`）；Node 24.15.0；Python 3.12.10；ffmpeg/ffprobe 不在 PATH（视频走 OpenCV 兜底）。

> **阅读提示（2026-12-29 后补）：** 本文记录 0.7.1 + 早期工作树的对比与选型。随后落地的 **0.8.0** 已新增第五个工具 `blender_anything_engine`、内嵌 BSD-3 精度运行时（38 个只读操作）、双技能（`blender-anything` + `blender-precision`）、`plan.contract`、证据锁与严格导出、盲评隐藏控制对/健康、跨轮缺陷注册表。因此下文“4 个工具”“一个 skill”“没有轮廓拟合/装配门/视觉报告”等描述只代表当时状态；当前能力与限制见文末“0.8.0 后记”。仍未实现的是 v0.9（`blender-craft` 技能、评审阶段契约检查、有向包围盒、团队交接）与 v1.0（共享运行时、相机求解/基准、可选完整技能包）。

## 0. 结论速览

- **没有做两个插件对同一物件的盲评对照实验**；下面的比较基于两边的工具面、随包方法论文档、本机实际可用性和验证结果。它足以回答“该往哪边投入”，不能替代受控建模评测。
- **高精度、真实实物还原优先选 `dsh-blender-plugin`。** 它的上限更高：有标定与量测（`img_*`）、轮廓反推（`shapesolve`）、截面/放样/扫掠/补片（`shape_*`、`surface_*`）、分件与装配干涉（`asm_*`、`object_fit`/`contact_lines`/`plane_seat`）、同机位验收（`visualreport_report`）和三态硬门（`gate_*`）。它更像一套“测量—建模—装配—验收”的工程工作台。
- **`dsh-blender-anything` 更强在流程可复现与证据审计，而不是几何上限。** 它把 ingest → plan → build.py → compare → critic/ledger → export 串成可重放的本地链路，适合无头、批处理和需要脚本/账本留档的参考驱动重建；但它本身不做相机求解、不做轮廓拟合，也没有装配/接触门，几何主要靠模型手写 `build.py`。
- **“精细度不够”主要不是插件二选一的输赢，而是缺输入、缺方法和缺闭环。** 没有真实尺寸、没有标定、单视角/少视角、自由手写几何、对不同机位/自动取景图做对比、缺少分件/接触检查和足够轮次的局部返工——这些都会让模型“大形有了，细节和尺寸不像”。换插件前应先补齐这些条件。
- **本轮已落地的优化：** 给 `dsh-blender-anything` 增加 `plan action=calibrate` 与 `action=measure`，把“已知实长 + 图像像素端点”变成可复算的 `px/mm` 和毫米值，并返回可直接粘贴进 `plan.evidence` 的证据；同时修复了它在 DSH 0.4 下被 `engines.dsh` 拒绝加载的问题。
- **推荐组合：** 精度优先用 `dsh-blender-plugin` 主建；若继续用 `dsh-blender-anything`，按本报告 §5 的标定流程走，并把 `dsh-blender-plugin` 的标定、截面/轮廓拟合、接触检查思想按阶段吸收（不要整包移植 239 个 op，也不要复制 GPL 的 addon 代码）。

## 1. 本机修复与验证

### 1.1 `dsh-blender-plugin`：Blender 可执行文件缺失

- **根因：** 不是机器上没有 Blender，而是插件的 Gateway 进程启动时没有读到 `blenderExe`。该 profile 的专属 home 下没有配置文件，`doctor` 的 `virtualGui.missing` 为 `["blender"]`。截图里出现的 **`Blender 4.2.10 LTS` 是插件的默认文案/标签**，不是运行要求；它的 `doctor` 字段仍写这个 label，但实际检查的是配置路径。
- **修复：** 新建 `D:\tool\dsh-home\dsh-blender\profiles\desktop-68693d02\dsh-blender.config.json`：

  ```json
  {
    "blenderExe": "D:\\tool\\Blender 5.3\\blender.exe"
  }
  ```

  然后让宿主 watchdog 拉起 Gateway（旧 PID 48660 → 新 PID 72748）。
- **验证：** Gateway `/doctor` 的 `virtualGui`：`enabled=true`、`ready=true`、`missing=[]`；`prerequisites` 里 `blender.ok=true`、`detail=D:\tool\Blender 5.3\blender.exe`；`win-hidden-desktop-helper.ok=true`。

### 1.2 `virtual-gui` 启动超时：真实原因是 Bridge 扩展没装

- **根因：** 配置修好后第一次 `blender_session {action:"start", kind:"virtual-gui"}` 仍在 20 s 后返回 `gateway_unreachable`。读实现可知：provider 起 Blender 后，Gateway 等待扩展握手 **30 s**，而宿主工具调用超时是 **20 s**，所以真正的 `addon_handshake_timeout` 被 20 s 截断成了“Gateway 不可达”。Blender 5.3 用户扩展目录中确实没有 `dsh_blender_bridge`，隐藏桌面里的 Blender 只能打开默认场景，永远不会回连。
- **修复：** 用 Blender 5.3 自带的扩展 CLI 安装并启用插件随包的 `dsh_blender_bridge.zip`（addon 2.1.1 / protocol 13，来自插件 `blender/addon/`，GPL-3.0-or-later）：

  ```powershell
  & 'D:\tool\Blender 5.3\blender.exe' --command extension install-file -r user_default -e `
    'D:\tool\dsh-home\profiles\desktop\node_modules\dsh-blender-plugin\blender\addon\dsh_blender_bridge.zip'
  ```

  安装到 `C:\Users\xulew\AppData\Roaming\Blender Foundation\Blender\5.3\extensions\user_default\dsh_blender_bridge`。
- **验证：**
  - `blender_session {action:"start", kind:"virtual-gui"}` → `ok`，会话 `virtual-gui:vgui-5b15cb3d6ae443e5b8c7eb10`，状态 `ready`；进程为隐藏桌面 helper + Blender 5.3。
  - `blender_session {action:"doctor"}` → `ok=true`，addon 已连接、`ping=true`、bpy 往返 422 ms。
  - `blender_py` 返回 `{"version":"5.3.1","scene":"Scene","objects":["Camera","Cube","Light"]}`；`blender_see` 取到视口帧。
  - `blender_run` headless 作业输出 `BA_HEADLESS_OK 5.3.1`（exit 0）。
  - `blender_op {op:"audit_mesh"}` 在 GUI 会话返回 `verdict=pass`（Cube，12 tris，法线/自交检查完成）；`img_help` 可读。
- **说明与边界：** 这证明 5.3 下的配置、扩展握手、GUI 会话、Python、取视口、headless 和至少一个真实算子链可用；**没有逐一跑完 239 个 op**。插件的 `doctor` 文案仍可能显示 “Blender 4.2.10 LTS”，只要 `detail` 指向 5.3 且 `missing=[]` 即可。新增扩展属于用户目录的个人安装；`dsh_blender_bridge` 是 GPL-3.0-or-later（上游 MIT 派生的重命名版本）。

### 1.3 `dsh-blender-anything`：被 DSH 0.4 拒绝加载

- **根因：** 清单写的是 `engines.dsh: >=0.3.0-rc.3 <0.4.0-0`；DSH 0.4.0-rc.1 下 `plugin_manager` 返回 `incompatible-version`，bundle 被跳过，当前会话没有 `blender_anything_*` 工具，也没有 `blender-anything` skill。
- **判断：** 对照 DSH 0.4 的适用升级指南，没有条目改到本插件使用的 `ctx.tools.register`、`ctx.inject(['skills'])`、`ctx.effect`、`defineTool` 或配置入口；属于 **stale declaration（过时声明）**，不是 changed surface。
- **修复：** 将 `package.json` / `package-lock.json` 的 `engines.dsh` 和可选 `@deepseek-ai/dsh-tools` peer 范围改为 `>=0.3.0-rc.3 <0.5.0-0`；在 DSH 0.4.0-rc.1 中重新启用 bundle 后：
  - bundle 行出现且 `enabled=true`；`list_plugins` 能看到 `include:dsh-blender-anything`（active）；
  - 会话获得 4 个 `blender_anything_*` 工具与 `blender-anything` skill；
  - `blender_anything_run {action:"doctor"}` → `ok=true`（Blender 5.3.1、Python 3.12.10、Pillow 12.2.0、NumPy 2.5.5、OpenCV 5.1.0；ffmpeg/ffprobe 缺失是可选检查；Sculta 可选缺失）；
  - 随包 skill 可加载（19,024 字符）。
- **说明：** 没有申请 version exemption，也没有改 registry 里的包；改的是本地 link 源码和 lockfile。

## 2. 高精度能力对照

| 维度 | `dsh-blender-plugin` 3.1.0-alpha.2.1 | `dsh-blender-anything` 0.7.1（含本轮 Unreleased 改进） |
| --- | --- | --- |
| 形态与工具面 | 6 个模型工具（`blender_session` / `blender_op` / `blender_py` / `blender_see` / `blender_run` / `blender_inspect`）；36 family / 239 op；GUI 优先 + 隐藏桌面 virtual-gui + headless 作业；有 addon/Gateway | 4 个工具（`blender_anything_ingest` / `plan` / `run` / `review`）；host-only；无 GUI 桥接；无头 `build.py`；重放/账本/导出链完整 |
| 参考摄取 | `img_digest`（轮廓/对称/直线/孔/比例尺/可读性）、`img_crop`、`img_annotate`、`img_probe`、`img_diff` 等 | 视频关键帧/联系表、高清静帧 2×2 细节裁切、重复图检测、可选 100 px 坐标网格；本轮起可做参考平面标定与量测 |
| 标定与像素→毫米 | `img_calib`：**多视图逐视图最小二乘 `px_per_mm`**，支持 shared 尺寸跨视换算与两两比对；`img_measure`：像素→mm 并与期望值比对；文档强调“正交也不共享同一 px_per_mm”“单应只校正取点平面”“跨深度误差不是 ±5%” | 新增 `plan action=calibrate/measure`：单图、单平面 2D `px/mm`，支持多条同平面已知长度一致性检查和记录；**不校正透视深度/镜头畸变**；每个视角需单独标定 |
| 轮廓/形状反推 | `shapesolve_solve`（正交解析投影 + numpy 光栅化，按轮廓 IoU 反推参数；通用于盒体/支架/车壳基础体）；`shape_*`（draft/sections/loft/revolve/regions/panels/search/fit 等）；`vehicle_*`、`human_*` 行业模板 | **没有**轮廓拟合或参数反推；需要模型读图、手动把尺寸写进 `build.py`；有 bbox 归一化轮廓 IoU/边界距离/彩色叠图，但官方明确是 heuristic diagnostic、不是 accuracy |
| 曲面与硬表面 | `surface_loft/sweep/patch → tessellate → validate → export`；车辆车身、变截面、钣金、轮组等专门 SOP；`geo`、`sculpt_*`、`uv_*`、`print_*`、`material_*`；文档对曲率/厚度/薄壁/鞍口等有具体做法 | 可用任意 `bpy`/`bmesh` 手写；无内置截面/放样算子、无车辆/人体/曲面专用流程；`build-guide` 提供 Blender 5.x 构建模式与陷阱 |
| 装配/接触/干涉 | `asm_manifest → asm_scan → asm_repair → asm_gate → asm_export`；`audit_measure/overlap/interference/connectivity/gate`；技能带 `object_fit.py`、`plane_seat.py`、`joint_gaps.py`、`contact_lines.py`、`saddle_joint.py`；三态 verdict | 只有 Mesh QA（非流形/退化/法线/材质槽等）和 plan↔bounds 弱对账；**没有接触/间隙/干涉/装配连接门**；验收 `acceptance` 是流程 6 项，不是质量分 |
| 同机位/还原度验收 | `visualreport_report`（同机位、同分辨率、同裁切；IoU/Dice/missing/extra/边界；bbox/面积/位置 mm；top_defects + 缺陷 crop + fix_hint）；`qc_render_views`、`qc_compare`、`gate_run`、`eval_run`、`deliver_export` | `compare` 并排图 + 启发式像素指标 + 可选 bbox 归一化剪影叠图；`lookdev`、`clay/wire` QA；`review action=status` 流程验收；`ledger` P0–P3 缺陷账本；`critic_prepare/record` 盲评；`grade` 可选 SSIM/LPIPS/CLIP（相对、无阈值） |
| 迭代与证据链 | `blender_see` 50–100 ms 交互回路；`blender_op action=loop`；`txn` 快照/回滚；receipt.v2（verdict/top_defects/next/coverage）；trajectory；md5/manifest；gate 三态 | `project.json.timeline` 保留 200 条；每次 build 保留 `runs/<runId>/build.py` + SHA-256；`build.py` 变更告警；`.build.lock` 防并发；`review-preset.json` / `review-recipe.json` 可重放；GLB 回读；导出 manifest/REPORT |
| 相机求解/摄影测量 | **不做自动相机求解/自动消失点**（`img_help` 明说 `img_calib` 不做自动消失点）；提供多视标定、对应点/关键点复核和同机位对照方法 | **明确不做**相机求解/SfM/摄影测量/分割/贴图重投影；`plan.camera` 与 `refcam` 是显式估计，不是求解结果；可通过 `plan.reconstruction` 记录外部重建/求解产物出处 |
| 可复现构建 | GUI 场景 + headless 作业 + 事务快照；`deliver_export` 需过门；依赖 addon/本地隐藏桌面 | 无头、跨客户端、纯本地脚本；`build.py` 是唯一几何来源，可版本化/重放；适合批处理、CI 式迭代 |
| 上手与依赖 | 能力强但体系庞大：需要装 addon/扩展、理解 session/lease/txn、按 SOP 和品类选路；文档 100 KB+ 级；GUI 与 headless 两条通路的语义要分清 | 更轻：四个工具 + 一个 skill；`build.py` 自由度高但把几何能力交给模型；无 addon；Blender/Python/Pillow/NumPy 即可；需要自己补测量与几何方法 |
| 许可 | host 插件 BSD-3-Clause；skill 部分 MIT（融合来源见 NOTICE）；Blender addon 扩展 GPL-3.0-or-later（ahujasid/blender-mcp 派生，保留 MIT 声明） | MIT，无 GPL 捆绑；可选 Sculta 外部 CLI 为 GPL-3.0-or-later 且不随包 |

### 2.1 两者的“证据”不是同一种东西

- `dsh-blender-plugin` 的证据偏 **几何与验收**：`verdict=pass/fail/degraded`、量测数字、干涉/接触/连通、同机位轮廓指标、导出门。它的强项是告诉你“哪些局部在毫米层面不对、为什么、下一步改哪里”。
- `dsh-blender-anything` 的证据偏 **过程与可复现性**：看到了什么、尺度依据、置信度、每次 build 的脚本哈希、对比图、P0–P3 缺陷账本、盲评 packet、可复制 recipe。它的强项是让过程可审计、可重放、可跨轮比较；它不声称自动判定“像不像”。

如果用户的核心诉求是“模型要像实物”，前者直接命中；如果核心诉求是“同一套流程能复现、能交给别人审、能无头批处理”，后者更合适。两者可以共存于同一 profile，但不要让它们同时改同一份场景/工程。

## 3. 为什么现在的模型“精细化不够、与实物差距大”

把常见原因按影响排序：

1. **尺度没有落地。** 只在口头上给一个“底座 176 mm”，却没有标定它在图上的像素跨度，也没有把它拆成每个部件的 `dimensions_m`；模型只能按比例猜，细部厚度/壁高/圆角/间隙自然漂移。
2. **视角和遮挡不足。** 单张主视图 + 视频抽帧能补一些轮廓，但背面、内腔、底部、接缝和厚度仍靠猜；没有标定过的多视图约束，就无法把“像”从某一角度推到三维一致。
3. **几何方法过于自由。** 让 LLM 直接写 `bpy` 基本体/布尔/倒角，缺少截面、母线、放样、扫掠、曲面片和分件接口；复杂物体常常“大形对、转折错、细节平”。`dsh-blender-plugin` 的 SOP 之所以长，主要就是在补这层方法。
4. **验收镜头不对。** `dsh-blender-anything` 的自动预览是自动取景正交视图，对比 IoU 是 bbox 归一化的，只能当形状诊断；它不能证明毫米级尺寸或同机位重合。`dsh-blender-plugin` 强调同机位 `visualreport_report` 与独立测点，也在文档里警告 IoU 只是必要条件。
5. **没有装配级检查。** 多零件物件（灯罩/灯柱/底座、壳体/轮组/内饰、支架/螺丝/接口）如果只有单件 Mesh QA，没有接触、间隙、干涉、连通检查，最后就会在接缝、穿插和支撑处露馅。
6. **材质/光照/纹理/微细节被当成“最后一步”。** 真实感还取决于尺度正确的材质、粗糙度、反射、布光、倒角、磨损、缝线、标识等；这些需要独立的 PBR/lookdev 检查和参考调色。
7. **迭代次数与返工方法。** 两三轮“看着差不多”的修改，抵不上按 P0（主形/比例/开口）→ P1（接口/结构）→ P2（细节/材质）定位后再同机位复测。`dsh-blender-anything` 的 ledger/critic 能记录，但前提是模型真的按优先级改。

## 4. 选型建议

### 4.1 按场景选

| 场景 | 首选 | 理由 |
| --- | --- | --- |
| 有明确尺寸、多视角/三视图、需要还原真实实物或机械装配 | **`dsh-blender-plugin`** | 标定量测、`shapesolve`、`shape_*/surface_*`、`asm_*`/接触门、同机位验收是现成的；上限最高 |
| 车辆/人体/壳体等有行业构造规律的题材 | **`dsh-blender-plugin`** | `vehicle_*`/`human_*`/`face_*` 与 SOP 直接支持分件、轮轴、曲面和接口复核 |
| 只有照片/视频，没有精确尺寸，要可复现脚本、证据账本和快速迭代 | **`dsh-blender-anything`** | 流程更轻、证据链/构建快照/recipe 完整；本轮新增的标定可把能拿到的真实尺寸用起来 |
| 无头批处理、自动重放、跨项目 recipe、导出留档 | **`dsh-blender-anything`** | 纯 host、无 addon；build.py + recipe/preset 可重放；`acceptance` 可做流程检查 |
| 实时交互看形、调材质、截图判断 | **`dsh-blender-plugin`** | `blender_py`/`blender_see` 的 50–100 ms 回路和 GUI 会话是它的主场 |
| 必须二选一且目标就是“更像实物、更精细” | **`dsh-blender-plugin`** | 只要补足尺寸/多视角和迭代，几何与验收工具远超 current `dsh-blender-anything` |

### 4.2 如果继续用 `dsh-blender-anything`，建议的最小高精度流程

1. 让用户提供 **至少 1 个真实尺寸**，最好 2–3 个；拍摄/收集 **正视 + 侧视 + 3/4 + 细节**，尽量用长焦、正对、均匀照明减少透视和反光。
2. `blender_anything_ingest` 时加 `measurement_grid: true`，按 100 px 网格读取坐标；不要直接目测整图像素。
3. 对每个视角分别 `plan action=calibrate`：用同一平面上的 1–2 条已知长度，给出 `plane`；多条长度不一致时先重取点或换平面。用 `action=measure` 量取部件尺寸；把返回的 `planEvidence` 写入 plan，并优先把 `dimensions_m` 填全。
4. 写 `build.py` 时按截面/母线/部件参数分段建立，少用一次成型的大布尔；对每个部件记录尺寸与位置，利用 `status.planReconciliation` 检查包络，用 Mesh QA 清理法线/非流形/退化面。
5. 每次改完先跑 `build`，再以**相同视角/裁切**做 `compare`；按 P0→P1 先修主形，再看细节。把缺陷写进 `review action=ledger`，必要时用 `critic_prepare` 做盲评。
6. 对关键尺寸做独立的第二次核对（另一张图/另一视角标定，或直接量最终求值网格）；只有标定平面内、且经过校验的数字才标 `measured`。
7. 导出前跑 `review action=status`、检查 `glbReadback`；在报告中明确哪些是 measured、哪些是 estimated/guessed，哪些视角/深度没有被验证。

### 4.3 如果选 `dsh-blender-plugin`，建议的最小高精度流程

1. 按 skill 的还原 SOP：先读 `references/实物建模实战.md` 和 `参考图通用还原SOP.md` 的品类段；先定范围/单位/坐标/接口/验收门。
2. `img_digest → img_probe/measure → img_calib`；无可靠标尺时只写比例，不写假毫米。用 `measurement_grid` 或 `img_annotate` 辅助读点。
3. 先做可比较的灰模（`shape_draft`/`blockout_base`/`vehicle_base`/`human_base`），核主形、负空间、截面和遮挡；不要直接堆细节。
4. 用 `shapesolve` 对轮廓/参数做反推（只比轮廓，必须换通路复核），用 `shape_*`/`surface_*`/`vehicle_*` 按部件做截面和曲面；细节再走 `sculpt_*`、扫描、布尔、阵列。
5. 多件物件按 `asm_manifest → asm_scan → asm_repair → asm_gate`，搭配 `object_fit`/`plane_seat`/`joint_gaps`/`contact_lines`；先接口后复制。
6. 用 `visualreport_report`（同机位、同分辨率、同裁切）与 `qc_render_views` 做还原度检查；`audit_mesh` 检查单件；`gate_*`/`deliver_export` 做交付门。把每次改动的同机位图和最差局部留档。
7. 需要真实感时最后做材质/布光：灰模阶段不用暗部/遮片掩盖问题；对照原图颜色、反射、透明度、粗糙度和微纹理尺度。

## 5. 本轮对 `dsh-blender-anything` 的优化

新增模块 `src/measure.js`，把标定/量测做进 `blender_anything_plan`（仍保持 4 个工具）：

- `action: "calibrate"`：
  - 输入：`project_dir`、`image`（`image-01`、帧/细节裁切/网格 id，或项目内图片路径）、`known: [{label?, p1, p2, mm}]`（最多 8 条，或 `p1`/`p2`/`known_mm`/`label` 单条简写）、`plane`、可选 `tolerance_pct`（0.1–10，默认 2）、`image_width`/`image_height`（非 manifest 图片路径时）。
  - 解析：源图/帧/细节裁切/网格的像素空间与边界；网格 id 按 `coordinateSpace`（通常 `source-pixels`）处理，细节网格按源像素的裁剪盒检查边界；路径不在 manifest 时要求显式宽高。
  - 计算：`px = hypot(dx, dy)`；每条已知长度给出 `pxPerMm`；取均值、`spreadPct`、状态 `single-pair`/`consistent`/`inconsistent`；只有声明了 `plane` 且不是 `inconsistent` 才标 `measured`，否则 `estimated`。
  - 输出：`references/calibrations.json`（含端点、mm、px、pxPerMm、spread、status、confidence、plane、caveats、notes）、`calibrationsPath`、`planEvidence`、warnings、nextSteps；`id` 为 `cal-01` 递增。
- `action: "measure"`：
  - 输入：`calibration: "cal-01"` + `pairs: [{label?, p1, p2}]`（最多 16 对，或 JSON 字符串）。
  - 输出：每对 `px`、`mm`、`m`、继承的 confidence/plane；`references/measurements.json`；`planEvidence` 可直接粘贴；`id` 为 `meas-01` 递增。
- 两个 action 都通过 `withTimeline(projectDir, 'plan', ...)` 追加 `plan` 事件，不改 `plan.json`；像素/边界错误、未知标定、未知图片都会给出明确错误。
- 文档：随包 `SKILL.md` 把标定加入第 5 步；`plan-and-evidence.md` 增加完整流程和“2D 平面直尺，不是相机求解”的纪律；`tool-reference.md`、`README`/`README.zh`、`usage.md`、`architecture.md`、locale、market entry、`CHANGELOG` 同步更新。
- 测试：`tests/js/measure.test.mjs` 6 项（解析、边界、标定一致性、量测换算、action 落盘与证据、路径模式）；`npm test` 全量结果见 §7。
- **真实 smoke test**（`D:\project\opensource\.tmp\precision-check-lamp`）：把台灯三张参考图 ingest 后，在 `image-01` 的 100 px 网格上取底座直径两端 `(596,1272)→(1058,1272)`，按已知 176 mm 标定得到 `cal-01 = 2.625 px/mm`，`measure` 回算同一条为 `176 mm`。这是**流程 smoke test，不是精度结论**：端点是目测网格取的、单条长度无法检查一致性；它也正好说明为什么跨平面/跨视角的值必须继续标定，而不能拿底座比例去量灯罩。
- 未做的部分：没有做相机求解、透视校正、多视图联合优化、轮廓拟合、自动点选、装配/接触门；这些留在路线图。

## 6. 后续值得借鉴/吸收的路线

### P1（对“更精细”最直接）

1. **轮廓/参数拟合**：借鉴 `dsh-blender-plugin` 的 `shapesolve` 思路，为 `dsh-blender-anything` 加一个“参数化基础体 + 正交轮廓 IoU”的可选求解器（例如盒体、支架、瓶身截面、简单车壳），结果必须换通路复核。注意它只在正交/近似正交、轮廓可分割时可靠；透视图需要相机或只做趋势拟合。
2. **分件尺寸对账**：现有 `planReconciliation` 只比整场景包络，且忽略旋转/未声明位置。可升级为按 `parts[]` 与 build 中命名对象/集合逐一比对尺寸，输出 `consistent`/`check`/`not_evaluated`；仍不假装是质量分。
3. **装配/接触检查**：把“多件是否浮空、接口是否有间隙、是否相交、薄壁/通孔是否被封”做成只读检查（BVH/测线/射线），产出一份带最差局部的报告；这能直接改善多零件物件的真实感。
4. **同机位对比增强**：`plan.camera` 是估计值，但可用手动对应点做透视对齐/单应，给用户一个明确的“同机位”选择；在文档里区分“同机位估计”与“自动求解”。

### P2（外部能力，不作为默认依赖）

1. **外部相机求解/重建适配**：按 2026-12-28 调研，可评估 TiElixir/blender-anything（MIT）或 COLMAP 等作为**可选**外部工具，产物通过 `plan.reconstruction` 记录来源/置信度/license；生成式 mesh 默认不作为 measured truth。
2. **留出视角（held-out view）**：从参考集中留一张视角不参与主要拟合，用于最终对比；可放进 review checklist 和 `critic_prepare`。
3. **材质/纹理/微细节**：扩展 `pbr-values`/`palette` 到更多材质类别，提供 roughness/metallic 取值建议和贴图尺寸/UV 建议；不默认网络下载。

### 不建议

- 为追 high-precision 把 239 个 op 全搬进插件：会增加维护面积和 prompt 负担；优先只吸收测量、轮廓拟合、装配/接触、同机位验收这几类“高杠杆”能力。
- 照抄 GPL 的 addon 代码：`dsh-blender-anything` 是 MIT，保持许可证边界；参考思路即可。

## 7. 本轮验证结果

- `dsh-blender-plugin`：`doctor` virtualGui ready/missing 空；`virtual-gui` 启动成功；`blender_session doctor ok=true`；`blender_py` → Blender 5.3.1；`blender_see` 视口帧；`blender_run` headless → exit 0；`audit_mesh` → pass；`img_help` 可读。
- `dsh-blender-anything`：`npm run validate` → 128 passed, 0 failed；`tests/js/measure.test.mjs` → 6/6；`npm test` 全量 → **Node 98 tests / 26 files（96 pass，2 个可选 live-Sculta skipped，0 fail）**，**Python 105 tests OK（skipped=16，均为 ffmpeg/ffprobe 缺失）**；`npm run test:e2e` → **PASS**（ingest → plan → build → compare → export、EEVEE、lookdev、preset、build lock、refcam、recipe 第 2 轮、clay/wire、palette、blind critic、grader 全部通过）；DSH 0.4.0-rc.1 下 bundle 激活、工具和 skill 注册、`doctor ok=true`。
- 未做：两插件同题盲评；239 op 全量 5.3 回归；多视图/相机求解精度测试；真实用户物件的精度基准。

## 8. 参考

- `dsh-blender-plugin` 随包 skill：`skills/blender-modeling/SKILL.md`、`references/实物建模实战.md`、`references/参考图通用还原SOP.md`、`references/multiview-calibration.md`、`references/曲面算法.md`、`references/验收清单.md`。
- `dsh-blender-anything`：`README.zh.md`、`docs/architecture.md`、`docs/development-plan.md`、`docs/external-tools.md`、`skills/blender-anything/SKILL.md`、`references/plan-and-evidence.md`、`references/review-checklist.md`。
- 2026-12-28 开源方案扫描：`docs/open-source-survey-2026-12-28.md`；调研副本 `D:\project\opensource\3d-skills-research\round2-2026-12-28\REPORT.md`。

## 9. 0.8.0 后记（2026-12-29）

上文的对比、选型和验证数字是 0.7.1 + 早期工作树时点的记录，保留为过程证据。随后落地的 0.8.0 已把多类高杠杆能力接入本插件：

- **第五个工具与内嵌引擎：** `blender_anything_engine` 以只读方式暴露六族 38 个操作（`reference` / `fit` / `planning` / `audit` / `assembly` / `visual`），包括 `shapesolve_solve`、`audit_measure`、`audit_mesh`、`audit_gate`、`asm_scan`/`asm_gate`、`visualreport_report` 等，并写回执；几何生成、曲面/车辆/人体构建、装配修复与导出通过 `build.py` 的 `ba_precision` / vendored runtime 完成。内嵌运行时为 BSD-3 `dsh_blender_runtime` 3.1.0-alpha.2.1（186 文件，不带上游 GPL addon）。
- **精度方法与二次复核：** 新增 `blender-precision` 方法技能（MIT 上游 `blender-modeling` 改编），包含截面/放样、接触/间隙、装配和验收方法；标定/量测、`parts[].objects`、`buildInputs`、`builtDimensions` 与 2D 标定数值检查形成可复算链路。
- **契约与证据锁：** `plan.contract`（strict/advisory）把尺寸、构建尺寸、Mesh QA、review、critic、ledger、engine 和隐式 `evidenceCurrent` 变成可核验闸门；成功构建自动 `audit_measure`/引擎检查并封存 `evidence/lock.json`；严格契约在创建交付物前拦截，失败返回 `CONTRACT_NOT_MET` 且不写/不覆盖交付物。盲评加入隐藏控制对、provenance/health 与 lock/review 绑定；账本升级为跨轮注册表 v2。
- **仍未解决/未交付：** 相机求解、透视校正、多视图联合优化、同机位求解与受控精度基准仍未交付（列在 v1.0 路线图）；有向包围盒、评审阶段契约检查、`blender-craft` 技能和团队交接属于 v0.9 计划；当前 `builtDimensions` 仍是世界轴 AABB，标定仍是每视角 2D 平面直尺，engine 输入是文件路径而非参考 ID，只有十个 gate op 可进契约。0.8.0 当前是本地工作树，未发布 tag/tarball/npm，也未更新 PR 或完成外部集成验证；见 `CHANGELOG.md`、`README.md` 与 `docs/verification.md` 的 0.8.0 addendum。

## 10. 1.0.0 后记（2026-12-29，初始快照；审查修复前）

> 以下 1.0.0 后记记录的是审查修复前的初始 1.0.0 口径（Node 205/129、共享运行时 BSD-3 许可、`e496…` 摘要等）；最终值见 §11。

上面的 0.7.1/0.8.0 记录与 0.8.0 后记保留为历史快照。随后落地的 **1.0.0** 工作树把 v0.9 与 v1.0 合并交付（**不存在 0.9.0 发布**；v0.9 功能计入 1.0.0），现状如下：

- **v0.9 已交付：** “部件声明的坐标系”维度校验（`plan.contract.builtDimensionsMode = auto|oriented|world`；`scripts/ba_local_metrics.py` 的只读 `local.metrics.oriented_extents` 与 `audit_measure` 同进程、同一 `iter-NN-measure.json` 回执；auto 对声明 `rotation_deg` 的部件使用 Blender XYZ Euler 部件坐标系盒，其余仍世界 AABB；旧 0.8 回执无 `oriented` 槽位时 auto 回退世界 AABB 并告警，显式 `oriented` 仍失败）；评审阶段契约门（`stage:"review"` + 1 起始 `pair`，目前仅 `visualreport_report`，`compare` 运行、回执写 `reviews/engine/`、绑定进 `latestReview` 与 critic binding、严格导出校验并覆盖篡改评审回执阻断）；团队交接（`review action=handoff` 写 `reviews/handoffs/handoff-NN.json`/`.md`，点时刻快照、不改证据）；`blender-craft` 原创手艺技能（第三默认技能，rank 603）。
- **v1.0 已交付：** 共享运行时（`BLENDER_ANYTHING_ENGINE_RUNTIME` 指向含 `dsh_blender_runtime` 的 Python 根或包目录；JS 记录 `source:"shared"`、绝对 `runtimePath`、源文件 `treeDigest`（排除 `__pycache__`/`.pyc`/`.pyo`）、`fileCount`、`kernelVersion`、BSD-3 许可、`manifestSha256:null`；Python 两个入口同变量并传给 `offline_bootstrap`；`doctor`/证据锁校验，共享树变化使 `evidenceCurrent` 失败；默认仍 vendored）；平面相机位姿（`reference.planar_pose`，catalog 第 39 个操作、地址 `local.camera`、`scripts/ba_camera.py` 纯 Python+NumPy，≥4 点 `Z=0` 平面单应+有界 LM 细化，完整内参下 OpenCV 约定位姿，输出 `suggestedPlanCamera`（estimated）但绝不写 `plan.json`；仅单视图平面、无畸变/skew/主点求解、非多视 SfM）；已知真值基准（`npm run benchmark`：旋转 120 mm 立方体世界 AABB 误差 x=+43.923/y=+43.923/z=0 mm，part-frame OBB 误差 0/0/0 mm，严格契约与评审阶段门通过；合成平面相机单应 RMS ≈9.57e-14 px、位置误差 ≈2.05e-15 m、旋转最大误差 ≈2.95e-15；是链路/精度检查，不是视觉质量评分）；可选完整技能包（`BLENDER_ANYTHING_SKILL_PACK=full` 加载 `blender-production`，rank 604；默认仅三技能）。
- **本工作树实测：** Node **205 tests / 39 files — 203 pass、2 个可选 live-Sculta skip、0 fail**；Python **129 tests OK（skipped=16，均为 ffmpeg/ffprobe）**，其中相机位姿 24 tests；`npm run test:e2e:precision` → **`PRECISION_E2E_PASS`**（七类显式检查+隐式 `evidenceCurrent`、评审阶段门、handoff 快照、篡改评审回执阻断且不覆盖 manifest；共享运行时以 `vendor/python` 重跑也 PASS）；`npm run test:e2e` → **`E2E PASS`**；`npm run benchmark` → **`BENCHMARK_PASS`**；`npm run validate` → **128 passed, 0 failed**；vendor check **VENDOR OK 186 files**；live DSH 重载后技能目录为三默认技能（`full` 加载 production），live `engine action=catalog` 返回 **39 操作/六族**（`reference` 10 个含 `planar_pose`），live `run action=doctor` 成功（required `precisionEngine=ok`、五个脚本检查）；未在 live DSH 跑完整 `plan→build→compare→export` 链路（由五工具 harness+真实 Blender E2E 覆盖）。
- **仍未解决/未交付：** 多视图 SfM/相机轨迹、真实镜头畸变与主点/skew 标定、真实照片相机基准、跨 Blender 版本受控基准、两插件同题对比仍未做；评审阶段目前只开放 `visualreport_report`；OBB 是声明部件坐标系盒而非最小体积 OBB；共享运行时仅以 `vendor/python` 作为共享路径实测，未用已安装的 `dsh-blender-plugin` 树做 E2E；基准是已知真值检查，不是视觉质量评分。**未发布 npm、未打 tag/提交 git、未更新外部目录 PR**；最新公开发布仍是 0.7.1。完整 1.0.0 状态见 `README.md`、`CHANGELOG.md`、`docs/verification.md` 的 1.0.0 addendum 与 `docs/v0.9-v1.0-plan.md`。

## 11. 1.0.0 审查修复后记（2026-12-29）

§10 与更早记录保留为历史。代码审查修复后，1.0.0 工作树的最终口径如下（未改版本号、未发布）：

- **测试与验证：** Node **227 tests / 41 files — 225 pass、2 个可选 live-Sculta skip、0 fail**（新增 `benchmark-camera-gate`、`doctor-runtime`、`tests/python/test_local_metrics.py` 等）；Python **132 tests OK（skipped=16，均为 ffmpeg/ffprobe；含 24 个相机位姿 + 3 个本地量测测试）**；`PRECISION_E2E_PASS`、`E2E PASS`、`BENCHMARK_PASS`、`npm run validate` **128 passed**。共享运行时完整 E2E 与 live DSH 重载是在审查修复前跑的，修复后未重跑（分别由更新后的单元测试与修复前 live 记录覆盖）。
- **厂商运行时摘要规范化：** `VENDOR.json` 与运行时摘要改为按 Unicode 码点排序；当前 `treeDigest` 为 `sha256:b1f1023d47fdd4ec55d216e38e2d476c4f90f3e1b8a88180ea2f85e20fc2de26`（186 文件），`VENDOR.json` SHA-256 为 `ee44f4c119ccd612dff654894f65a605b677aa0560eb8df98c41632fb0168d55`；旧 `e496…` 是旧排序值，作为历史保留。
- **共享运行时：** `source:"shared"` 时 `license` 改为 `null`（不再硬编码 BSD-3-Clause）；相对路径的环境变量按仓库根解析（JS 与 Python 一致）；文件原地变化会重算出处；`doctor` 标注共享失败并检查 **7 个**随包脚本（含 `ba_local_metrics.py`、`ba_camera.py`）。
- **契约/引擎：** `denyArgs` 现含 `manifest`（build/review 检查递归拒绝）；build 契约仍为 10 个 gate op，另支持 review 阶段 `visualreport_report`；`requiredReferences`/`minComparePairs` 由 review、critic 与 review-stage 检查执行，声明却无执行者会发 warning；`ledger` 要求最新轮次**等于**当前 build；`notHeld` 文案更新。
- **评审/状态/计划/OBB：** advisory 契约失败时 `status` 的 `contract` 清单项为 ok、`readyForExport` 可为 true、summary 写 `plan contract not met (advisory)`，但 `contract.ok` 仍为 false；legacy `reviewAfterBuild` 忽略 gallery compare 并将跨 build 的 review 判 stale；自定义构建脚本按 `latestBuild.script` 跟踪；`buildInputs`/`reconstruction.files` 拒绝盘符相对路径（如 `C:foo`）、UNC/前导反斜杠与 `..`；`imageOverview` 以别名和 derived 路径同时进入 `pairRefs.referenceIds`；OBB 保留原始空白/精确对象名，要求 3 个有限 rotation 数值；handoff 产物含真实构建脚本哈希并保留 `__proto__` 等 owner key。
- **基准与相机：** 新增公开相机门禁（`scripts/benchmark_camera_gate.mjs`：单应 RMS ≤ 0.01 px、位置误差 ≤ 0.001 m、旋转最大误差 ≤ 0.001），报告写 `camera.thresholds`/`gateFailures`/`gateOk` 与 `checks.cameraOk`，失败非零退出；步骤计时已填充（本次 13 步 / 7846 ms）；已知真值数值不变（AABB +43.923/+43.923/0 mm；OBB 0/0/0；RMS 9.568173158301911e-14 px；位置误差 2.0498542813631327e-15 m；旋转误差 2.9525623527184415e-15）。review-stage visualreport 阈值（`iou_pass=0.01`、`iou_fail=0.001`、`max_missing_frac=0.99`、`max_extra_frac=0.99`）刻意宽松，只验证门禁与收据绑定，不代表视觉质量。仅用 `focal_px` 内参时 `suggestedPlanCamera` 不含毫米字段，不能直接保存为 `plan.camera`（`focal_length_mm = focal_px * sensor_width_mm / image_width`，或传毫米三件套）。
- **仍未解决/未交付：** 多视图 SfM、真实镜头畸变标定、真实照片相机基准、跨 Blender 版本受控基准、两插件同题对比、review 阶段更多 op；共享运行时任意第三方树兼容性未验证；未发布 npm、未打 tag/提交 git、未更新外部目录 PR，最新公开发布仍是 0.7.1。完整最终状态见 `README.md`、`CHANGELOG.md`、`docs/verification.md` 的 **1.0.0 review-fixes addendum** 与 `docs/v0.9-v1.0-plan.md`。
