# 先行研究：blender-anything 与 dsh-blender-plugin

> **调研快照**：2026-12-18。`TiElixir/blender-anything` 取 commit `4b9a32c`；`sixtysevenlf/dsh-blender-plugin` 取 commit `c8d2475d`（`v3.1.0-alpha.1`，`git describe` 为 `v3.1.0-alpha.1-399-gc8d2475d`）；`dsh-blender-anything` 取 0.1.0 工作树（含 `src/`、`skills/`、`tests/`、`docs/` 与 README）。
> **依据**：两个参考项目只做了文档、源码、许可证与公开元数据的阅读，未运行或复测；dsh-blender-anything 部分阅读了本仓库源码、README、`docs/testing.md`、`docs/architecture.md` 与 tests，并引用 2026-12-18 的本地验证记录（`docs/verification.md`，发布前更新）。行号以该快照为准。路径约定：`README` 指各仓库根目录的 README.md；blender-anything 的 `scripts/…` 指 `skills/blender-anything/scripts/…`；其余路径相对各自仓库根。
> **用词**：「已核实」是能在上述快照或验证记录中定位到的事实；尚未核实的事项（如完整 E2E、GitHub 发布）会明确标出。
>
> 本文为独立技术调研，与两个项目无隶属、合作或背书关系，不构成法律意见。Blender 是 Blender Foundation 的商标。

## 摘要

两个参考项目解决的是同一大类问题的两端：一个把「从真实参考重建」做成小而深的证据工作流，另一个把「通过 DSH 驱动 Blender」做成大而全的工程平台。dsh-blender-anything 的定位落在两者之间，但刻意窄得多。

| 项目 | 它是什么 | 最值得借鉴 | 最需要警惕 |
|---|---|---|---|
| **blender-anything** | Claude Code 插件 / 技能 + 12 个 Python 脚本：手机视频 → 标记 → 联合求解相机、表面与点 → 量测 → Blender 重建 → 灯光与颜色拟合 → 对比 | 证据三分（measured / estimated / guessed）、stderr 与「测不准就说」、同参考对比的迭代闭环、用合成真值自证 | 强依赖手工标记与自研求解器；非一键、耗时长；只在少量样例和一种 agent 上验证过 |
| **dsh-blender-plugin** | DSH 原生插件 + Blender addon + Gateway：6 个模型工具、36 family / 239 op 的通用建模、审计、装配、验收与导出平台 | DSH bundle 接入、小工具面 + 大目录、三态 verdict 与验收门、契约单一源与测试门禁、租约 / 事务 / 作业 | 体量与耦合成本高（约 10.5 万行产品代码）；GUI 优先、以 Blender 4.2 为测试基线并依赖自研 addon；许可混合 |
| **dsh-blender-anything**（0.1.0 已实现） | DSH 原生 bundle：4 个工具 + 1 个随包 skill，把视频 / 照片 / 高清静帧走完「参考摄取 → 证据化场景计划 → 无头 Blender 构建 → 同参考对比 / 复核 → 导出」；无 GUI 桥接、无 addon | 把前两者的有效机制缩到可运行的小实现：证据分级 + 计划校验、可重跑 `build.py` + 无头 Blender、同参考 compare + checklist | 无相机求解 / 摄影测量；预览是自动取景的 Workbench 图，不是参考机位匹配；单项目无锁；验证只覆盖 Windows + DSH 0.3.0-rc.3 基线，模型质量无客观基准 |

一句话概括：blender-anything 教我们把「知道多少」写进产物，dsh-blender-plugin 教我们把「怎么协作、怎么验收」做成契约；dsh-blender-anything 只取其中与「参考驱动、无头、DSH 原生」相符的部分。

## 1. 阅读范围与证据口径

| 仓库 | 快照 | 规模读数（本次粗算） |
|---|---|---|
| `TiElixir/blender-anything` | `4b9a32c`（2026-12-17） | 12 个 Python 脚本约 1,392 行；测试约 240 行；`SKILL.md` 148 行；3 篇参考文档 231 行；示例含 2 个合成场景与真值 JSON |
| `sixtysevenlf/dsh-blender-plugin` | `c8d2475d`（2026-12-09） | 1,388 个受跟踪文件；产品代码约 10.5 万行（TS 主机、runtime、shared、Web client + Python 领域库 + addon）；测试约 5.5 万行（仅 `.ts` / `.py`）；`docs/*.md` 5,417 行；`skills/*.md` 1,899 行；`contracts/source/*.json` 2,865 行；15 篇 ADR；`CHANGELOG.md` 2,158 行 |
| `dsh-blender-anything` 0.1.0（本次项目） | 工作树，2026-12-18 | src 13 个 ESM JS 文件约 2.0k 行；scripts 3 个 Python 脚本约 3.0k 行；测试 18 Node + 32 Python（其中 Blender 11 项在 5.2.1 实测通过）；skills 6 个文件；验证记录见 `docs/verification.md`（发布前更新） |

规模数字为本地文件行数粗算（参考项目按 `git ls-files` 的受跟踪文件；dsh-blender-anything 按 2026-12-18 工作树，排除 `node_modules`、`.test-tmp` 与缓存），只作量级参考，不是代码质量指标。GitHub API 在 2026-12-18 的读数为：blender-anything 646 stars / 46 forks，dsh-blender-plugin 2,548 stars / 132 forks；它只表示关注度，不构成质量判断，且随时间变化。

证据写法：`README:21`、`docs/architecture.md:19-25`、`scripts/solve_scene.py:110-126` 之类的引用，路径与行号都指上述快照。作者在 README 里自报的精度数字会标明是「作者报告」，不是本次调研复测。对两个参考项目没有运行、也没有逐行审计；对 dsh-blender-anything 的验证状态引用本地验证记录，本次修订同样没有重跑测试。许可证解读不是法律意见。

---

## 2. blender-anything

### 2.1 它是什么

`TiElixir/blender-anything` 是一个面向「把真实场所重建进 Blender」的 Claude Code 插件：`.claude-plugin/plugin.json` 声明 `name` / `version: 0.1.0` / `license: MIT`，并把 skills 指向 `./skills`；README 给出的安装方式是 `/plugin marketplace add TiElixir/blender-anything` 与 `/plugin install blender-anything@blender-anything`（README:44-49）。主体是给模型读的 `skills/blender-anything/SKILL.md`（148 行）加 12 个普通 Python 脚本。README 说，其他能读 `SKILL.md` 的 agent 也能直接用，但目前只在 Claude Code + Claude Opus 5.5 上试过（README:57）。

它要解决的问题是：给一段手机拍的视频（可选再给一个已知尺寸、扫地机器人户型图、LiDAR / 摄影测量扫描），求出相机位置与场景几何、换算成米、在 Blender 里重建、匹配曝光与镜头雾化，再用同机位渲染和原帧对比。README 的承诺是它还告诉你「什么是量出来的、什么是猜的」（README:21）；结束时应交出 `.blend`、总览渲染、对比图和证据表（SKILL:143）。

环境要求：Blender 5（实测 5.3，旧版未测）、ffmpeg、Python 3.10+；`numpy>=1.24`、`scipy>=1.10`、`pillow>=10` 装进**项目自己的 `.venv`**，不装到系统或用户 Python（SKILL:14-40；`requirements.txt`）。

### 2.2 工作流

`SKILL.md:10` 把循环写成 **frames → marks → solve → measure → build → light → compare**，最后再对比较结果回到需要的步骤：

| 步骤 | 做什么 | 主要工具 |
|---|---|---|
| 1 看 | 抽帧、联系表、像素网格；判断拍摄时间、光源、表面与已知尺寸，必要时用扫描或平面图做第二意见 | `frames.py` `extract` / `sheet` / `grid` / `crop`（SKILL:42-58） |
| 2 标 | 选 20–40 个清晰帧，每帧标 8–15 个可辨认的点，写进 `scene.json` | `scene-config.md`（SKILL:60-68） |
| 3 解 | 求解相机、表面与点；读报告（中位误差、not solved、SCALE IS A GUESS、stderr） | `solve_scene.py`（SKILL:70-83） |
| 4 量 | 两视图三角化、贴面上的点、已知高度、太阳方向；也可正射看地面查比例 | `measure.py`、`flatten.py`（SKILL:99-101） |
| 5 建 | 写一份基于 `kit.py` 的场景脚本，每次从头重跑 | `kit.py`、`examples/rebuild_example.py`（SKILL:103-118） |
| 6 光色 | 先 `--raw` 渲线性图，拟合每帧曝光与镜头雾化，再按色块比值校色 | `render_views.py`、`fit_look.py`、`compare.py colour`（SKILL:120-132） |
| 7 对 | 同机位并排图；逐条列出仍不对的地方，改一组再对；宣布完成前把不足说清 | `compare.py sheet`（SKILL:134-148） |

### 2.3 关键机制

#### 2.3.1 人工标记驱动的联合求解，不是自动 SfM

输入 `scene.json` 描述五类东西（`references/scene-config.md`）：`surfaces`（vertical / level / plane，或 `room` 给出四边形房间 + ceiling）、`points`（`obs` 帧号→像素、`on` 最多三个面、可选 `offset` 与 `init` 初值）、`grids`（瓷砖 / 砖 / 铺装的接缝编号与间距，最可靠的尺度来源）、`relations`（`distance` / `z` / `same_z` / `same_xy` / `from_surface`）、`cameras` 与 `focal_guess`。

`solve_scene.py` 做的事情可以看成一个带约束、用 numpy 手写的小规模 bundle adjustment：

- **未知量**：各墙的朝向与偏移（第一面竖墙固定，防止世界漂移）、水平面的高度、一般平面的方位 / 俯仰 / 距离；最多 3 个面上的点被投影回面；网格接缝按固定间距约束；相机位姿、焦距 `f` 和径向畸变 `k1` 一起优化（`solve_scene.py:36-98`、`202-245`）。
- **目标函数**：鲁棒损失 `2 * (sqrt(1 + r²) − 1)`，Levenberg–Marquardt 式阻尼；Jacobian 用按列着色分组的数值差分（`110-126`）；求解器只依赖 numpy（文件头 `:9`）。
- **初始化与稳健化**：逐帧 resection 时对候选朝向做扫描（`150-166`）；点用射线求交（`182-200`）；逐帧加入并在步数节点上 bundle；`repair()` 将离群相机 / 点重新求解（`168-177`）；`enrol()` 再招回早期没解出的帧（`247-257`）。焦距初值试 5 个乘子（1、0.88、1.14、0.78、1.28），按解出相机比例与中位残差选优（`311-323`）。
- **不确定性**：最终 bundle 用数值 Hessian 的伪逆算每个点的每轴 `stderr`，并用中位 miss 放大（`240-243`，`286-288`）；相机带 `n_marks` 与 `median_px`。报告会直接说 `SCALE IS A GUESS`（`:301`）、poorly placed、never placed、worst marks、少于 5 个 mark 的相机不可用来量测（`:294-308`）。`scene-config.md:117` 也提醒：误差假设 mark 与网格间距是对的，它不知道你数错了一块砖。

结论：这套求解器的可信度来自 **约束**（点贴面、接缝间距、关系）与 **显式的不确定性**，不是来自自动特征匹配。它不是一键式重建，也没有自动多视图匹配。

#### 2.3.2 让「测不准」可见的量测工具

- `measure.py` 的 `tri()` 用重加权最小二乘；打印两束光线的最大夹角，小于 5° 就报 `WEAK DEPTH`，并建议改用 `on()` / `at_height()`（`measure.py:13-14`、`30-36`）。还有 `on`、`at_height`、`radius`、`sun`（从物体与影子求太阳方向）、`scan`（在已对齐的点云上取第一层表面）。
- `flatten.py` 把某个已解出的面正射展开，带米制刻度；用它从上方数瓷砖间距，就知道比例错了几个百分点（`flatten.py:1-8`）。
- `scan.py` 读 PLY / OBJ / LAS：`prepare` 清洗、找平、把地面放到 z=0、识别墙面并画 `plan.png`；`align` 把扫描叠到解上，按面和距离打印差异，超出扫描自身误差的打印 `<-- check`；`feed` 用扫描的距离给解补尺度；`cameras` 用 RealityScan 的相机。文档强调「差异是问题，不是判决」（`references/scans.md:84`）。`realityscan.py` 是 Windows 上无窗口调用 RealityScan 的脚本。
- `fit_look.py` 从 `--raw` 线性渲染拟合：每帧一个曝光（中段亮度的中位比），以及一次镜头雾化（对模糊后的高光做非负最小二乘，4 个模糊尺度 × RGB）；`compare.py colour` 给每块色斑的 hue 比值与亮度比。README 与 `light-and-materials.md` 给出了使用顺序：曝光 → 光色 → 大面 → 小物。

#### 2.3.3 建场景 = 可重跑脚本 + 挂到对象上的证据

`scripts/blender/kit.py` 是 Blender 内的积木：`reset()` 设 Cycles、Standard 视图变换、去噪等；`mat` / `tiles` / `strip_light` 造材质（后者让灯带只朝一个方向发光）；`mesh` / `box` / `tube` / `lathe` / `grid` / `Surface` 造几何；`shell` 用解出的房间铺墙地顶；`box_from` 用解出的 8 个角点做盒子——按 `stderr` 丢掉可疑角点，4 个角不全就从其余角点补（`kit.py:188-199`）；`drape` / `inflate` / `curtain` / `fur` 做布料、垫子、窗帘与毛；`daylight` 设太阳与天空；`add_cameras` 为每帧解出的相机建机位，再建一条带关键帧和逐帧曝光的 `Cam_walkthrough`；`add_haze` 把拟合出的雾化做成 compositor 节点组。文件头说得很清楚：一切以米为单位，场景是普通脚本，重跑就从零重建（`kit.py:1-8`）。

**证据字段**：`evidence(obj, status, basis, error)` 接受且只接受 `measured` / `estimated` / `guessed` 三档，写入对象自定义属性；`write_evidence(path)` 汇总所有对象，**未打标的对象也会以 `UNTAGGED` 列出**（`kit.py:203-217`）。SKILL 对三档有严格定义：measured 是求解器或真实三角化放的，不是「看起来对」；estimated 是单视图或按常见尺寸推的；guessed 是视频从未拍到的（SKILL:107-116）。

`snapshot.py` 可以把 `.blend` 读成 JSON 并 diff，用来在覆盖别人文件前看对方改了什么（SKILL:145-148）。

#### 2.3.4 用已知真值的合成样例自证

`examples/make_example.py` 生成 night-room 与 courtyard 两个**凭空造、每个尺寸都已知**的场景：24 帧手机轨迹、每帧自动曝光、带 ~1.2 px 噪声和 ~1.5% 大幅离群点的 marks（`make_example.py:1-6`、`60-70`），并写出 `truth.json`（点、相机、焦距、雾化）。

测试不依赖 Blender 或 RealityScan：`test_solver.py` 在带墙 / 街景两个合成场景上检查相机全部解出、点误差、房间尺寸与「声明的 stderr 是否诚实」（至少 85% 的点落在自身 3σ 内）；`test_scan.py` 做带噪声的假扫描测 `prepare` / `align` / 读取；`test_examples.py` 用样例重解到真值；`test_frames.py` 检查抽帧时刻。CI 在 Python 3.10 与 3.13 上跑 `unittest`（`.github/workflows/test.yml`）。

README 给出的成绩（作者报告，本次未复测）：两个合成场景 24/24 相机解出，典型位置误差 0.8 cm / 1.6 cm，焦距 636 / 642（真值 640），曝光误差在 0.2 / 0.01 档内；真实 33 秒片段从粗猜出发解出 32/38 帧，mark 中位误差 1.6 px，房间尺寸与手工精调差约 5%（README:151-167）。README 还主动注明：封面房间经过多轮手工修正，示范用的逐帧路径是拿渲染对视频校过的（README:166）。

仓内另有两份 eval：`skills/blender-anything/evals/measure-a-courtyard` 与 `rebuild-a-night-room`。每份只有 `case.yaml`、`prompt.md` 和一段 LLM trace grader（如 courtyard 的期望是「小亭约 2.20 m 高、店面约 7.5 m 长，各带诚实误差，并说明尺度来自铺装」）。

### 2.4 可借鉴之处

1. **证据分级写进对象，且强制暴露未打标的东西。** measured / estimated / guessed 三档 + basis + 误差；`UNTAGGED` 让「忘了说怎么知道的」不能被静默放过。dsh-blender-anything 的 `blender_anything_plan` 用的就是这组三档，加上 `scale.status` / `scale.basis`（`skills/blender-anything/references/plan-and-evidence.md:18-26`、`src/plan.js:48-125`）。
2. **把不确定性说到具体数字。** 点的 stderr、每台相机的 mark 数、`WEAK DEPTH` 的 5° 阈值、`SCALE IS A GUESS`、worst marks 排名。不是泛泛地「误差可能存在」。
3. **先量后建、同参考对比的循环是明确的。** README 的流程图和 SKILL 的 7 步循环把「对比 → 改 → 再对」写成了默认动作（README:103-121；SKILL:134-142），并且结束时必须交对比图和证据表。
4. **中间产物落盘、脚本可重跑。** `scene.json` → `solution.json` → `look.json` → `scene.blend` → renders；场景本身是一个可以 `blender -b -P` 重跑的 Python 文件。对 dsh-blender-anything 的 `run` 工具来说，这意味着「构建」应是一份可审计、可复现的脚本而不是一次性会话状态。
5. **用已知真值的合成样例给方法打分。** 不追求大而全的 benchmark，而是造能算出真误差的场景，并检查「自称的误差是否诚实」。成本低，很有说服力。
6. **尊重用户文件与隐私。** 覆盖 `.blend` 前先 snapshot + diff；隐私要求是 leave people out、替换可读屏幕与车牌、不外传 footage（SKILL:145-148）。
7. **技能文档短、命令可照抄。** 148 行的 SKILL 加 3 篇 231 行的参考文档，每个工具都对应具体 CLI 用法（README:128-142 有脚本表）。

### 2.5 局限与风险

以下是作者自述与对源码结构的观察，分开列出。

**作者自述的边界**

- 明确说不是 one-click：「A detailed room can take an hour or more」（README:169）。需要人来标点、读误差报告、多轮修正。
- 擅长 rooms / shops / facades / streets / courtyards / furniture / boxy objects；**不擅长** trees、terrain、water、crowds、mirrors、glass walls。cloth folds、小杂物和花纹只求「相似」，看不清的地方是 guess（README:160-164）。
- 只在 Claude Code 上试过，只用 Claude Opus 5.5 做过封面房间；其他 skill 宿主「能读就能用」但未经验证（README:57）。
- 只在 Blender 5.3 上测试；`add_haze` 依赖 `scene.compositing_node_group`，Blender 4 没有该字段（`light-and-materials.md:56-58`）。RealityScan 脚本是 Windows 专用；扫描方面 iPhone、Polycam 等导出未测（`scans.md:142-144`）。
- 精度数字来自 2 个合成场景 + 1 段真实片段；不是广泛基准。README 自己也说真实片段「有模糊和杂乱」。

**结构上的观察**

- 核心成本在人：20–40 帧 × 8–15 mark 的手工读图，且「这一步决定后面所有步骤的上限」（SKILL:68）。没有自动特征匹配或自动点跟踪。
- 求解器是自定义、针对「平面 + 贴面点 + 网格 + 少量关系」设计的，不是通用 SfM；`init`、相机初值与 `focal_guess` 通常是人工先验（`scene-config.md:40-41`、`67`、`89-91`）。
- 它是 Claude Code 的插件形态，不是 DSH 插件：没有模型工具 schema、没有作业队列、没有会话 / 租约 / 审批、没有机器可读的 verdict。流程纪律靠 SKILL 文字约束 agent。
- 脚本调用依赖宿主 shell 与本地 Python 环境；跨平台注意点散在 SKILL（如 Windows 的 `.venv/Scripts/python`，SKILL:38）。
- 代码量小（约 1.4k 行脚本）是优点也是边界：Blender 侧只有若干基础几何与模拟积木，复杂物体仍要 agent 自己写 bpy。

---

## 3. dsh-blender-plugin

### 3.1 它是什么

`sixtysevenlf/dsh-blender-plugin` 是一个 **DSH（DeepSeek Harness）原生 host 插件**：它把 DSH 接到 Blender，让 agent 在真实 Blender 会话里建模、检查、验证和导出。README 说「正常流程是 GUI 优先：开 Blender、连 addon，让 agent 看、改、验；没有 GUI 时后台无头作业仍可执行脚本并回渲染帧」（README:5）。

快照为 `v3.1.0-alpha.1`。文档自报的对外计数：**6 个模型工具**（`blender_session` / `blender_op` / `blender_py` / `blender_see` / `blender_run` / `blender_inspect`）、**36 families / 239 ops**、**25 个 addon 命令**（加传输用的 ping 共 26 条 wire 命令）、29 条 HTTP 路由、protocol 13（README:152；`docs/architecture.md:33-37`）。`blender_op` 是那个「大目录」：建模、审计、装配、QC、门禁、导出、动画等的操作都在它后面；其余 5 个工具各自是一条产品边界（会话 / Python / 取帧 / 作业 / 只读检查）。

### 3.2 DSH 集成方式（对 dsh-blender-anything 最直接）

- **Bundle 声明**：`package.json` 的 `dsh.bundle.patch` 指向 `./cordis.patch.yml`，后者 `insert` 一条 `id: dsh-blender-plugin` 的插件行；`package.json` 还有 `dsh.client`（`platform: web`）用于 Web 客户端注入。安装路径是 npm 包 + `dsh plugin --profile <profile> add dsh-blender-plugin@3.1.0-alpha.1`，或 Desktop 的 Plugins 页；装完 Web/TUI 需重启（README:43-70）。
- **宿主入口**：`src/index.ts` 只 re-export 插件 API（`name / inject / Config / apply / __internals`）与 `frameDedupe` / `resetFrameCache`；`inject = ['tools']`（`src/plugin.ts:47-48`）。工具注册全部经 `ctx.effect(...)`，卸载时按逆序释放；旧工具名通过 `ctx.tools.guard` 变成迁移提示（`src/tools/index.ts:20-24`）。
- **可选服务**：`src/host/skill.ts` 用 `ctx.inject(['skills'], ...)`（`:134`）等 skill 服务可用时才注册，避免宿主没有该服务时报错；`registerBundledSkill(ctx)` 在 `apply()` 里、甚至在 `schemastery` 解析失败的降级分支之前调用（`src/plugin.ts:167-170`），所以工具降级时技能仍可用。随包 skill 的 rank 是 600（`src/host/skill.ts:8`）。
- **随包 skill**：`skills/blender-modeling/SKILL.md`（约 90 KB）随 npm 包分发；DSH 加载时自动注册为 bundled skill，也提供 `install.sh` 给非 DSH 宿主。`llms.txt:27-31` 称独立仓库只是镜像。
- **配置 schema**：`Config` 用 schemastery 声明 `port`、`autoStart`、`tui`、`allowVirtualGui`、`features.dnn`、`cache.render`、`vision.*`；`package.json` 对 cordis/schemastery 的带 scope 与不带 scope 两种包名都标 optional，以兼顾不同 DSH 版本（`package.json` 的 `peerDependenciesMeta`）。
- **界面接线**：Web 侧有 Blender Presence 侧栏 tab（`/blender-presence` 可打开），TUI 侧有选中 chip、页脚状态、@ 提及与 `/blender` 命令；这些是 host 的接缝，缺失时静默关闭（README:29）。`src/client/index.js` 约 3.4k 行。
- **验收判据**：不是「装上了」而是 `doctor` 的 `kind === ok`（`curl .../doctor` 或 `blender_session(action="doctor")`），其他错误表述都不算验收（README:61-69）。

### 3.3 运行架构

```text
DSH host
  -> src/ 工具层
  -> Gateway HTTP (127.0.0.1:39877)
  -> engine dispatch
  ^ WebSocket /addon（addon 主动拨出）
  -> Blender addon
  -> bpy
```

`docs/architecture.md:19-25`：DSH host 与 Gateway 在 Node 里（Gateway 可嵌在 host），Blender addon 在 Blender 里主动拨 Gateway、**没有入站监听**，addon 是唯一调用 bpy 的进程；Gateway 管 jobs、leases、sessions、receipts、routing；host 管模型工具与无头 / 降级策略。

关键组成：

- **GUI 会话与归属**：每个接入的 GUI Blender 在 Gateway 有一份内存会话：owner、caller、scope grants、human pause、human edits、presence；`claim` / `grant` / `revoke`、写租约、别的会话持有时写路由返回 409，只读 op 豁免（`architecture.md:134-165`；README:194）。会话状态是 best-effort 的，不存场景数据。
- **Agent presence**：每次成功 `blender_see` 后冻结当时的视图 / 投影 / 尺寸，用 `SpaceView3D` 的 `POST_VIEW` / `POST_PIXEL` 画蓝色视锥与短 id；它不写场景、不动用户视口。Web 侧栏另有 Presence tab（README:165-170）。
- **作业与无头**：`blender_run` 是唯一作业入口，`submit` 后立即返回 job id（`kind=render` 或 `kind=headless`），再 `status` / `wait` / `collect` / `cancel` / `list`。`job-<uuid>` 的队列状态落在 `home/queue/queue.json`，`home/jobs/index.jsonl` 是只读导入源（`architecture.md:166-178`）。渲染可要 `beauty` / `depth` / `normal` / `object_index` / `alpha` 五个 pass，附 `manifest.json`，并有一个以场景身份、帧、相机、分辨率、采样、引擎、pass 集合与 manifest 版本为键的渲染缓存（`architecture.md:179-237`）。
- **持久内核**：`blender_py` 在已 attach 的 GUI 会话里跑 Python，变量存在持久内核 K 的 `sys.modules` 里，是 REPL 语义；`see=true` 回一帧。`blender_see` 支持 `viewport` / `camera` / `custom`，`frame` / `sequence` 两种模式。`blender_inspect` 只读列出 / 执行 addon 命令（README:156-161）。
- **契约层**：36 family 的 op 以 catalog 为入口，带 `did_you_mean`、`<family>_help`；执行 op 需要 ready 的 GUI 会话（catalog / dry-run 本地只读）；`blender_op` 还有 `loop`（GUI 内参数搜索）、`opt`、`preset`。`contracts/source/*.json` 是路由、目录、工具、错误、op 策略的单一来源，`scripts/gen.mjs` 生成各语言投影并校验（`architecture.md:499-529`）。
- **质量工程**：4 层测试（unit / contract / integration / e2e，`architecture.md:397-418`）；成体系的结构门禁、覆盖阈值、函数 80–120 行债务台账、例外项必须带 owner 与 reviewBy、15 篇 ADR（`architecture.md:420-610`）；`npm run gate` 是 CI 唯一入口。
- **验收与证据**：三态 `verdict`（`pass` / `fail` / `degraded`，`degraded ≠ 通过`，`ok` 只表示「跑完了」）与强制门（`gate_*`、`deliver_export require_gate`）贯穿；`docs/证据分级与读图纪律.md:23-43` 把证据分成 L0 数值表 / L1 轮廓叠合 / L2 异常小裁切 / L3 成品渲染，并要求 L0 不出 FAIL 不读图、每轮读图有预算与断言；`docs/假设驱动建模-cookbook.md:80-171` 给出候选假设、参数区间、可辨识性（`unresolved` 必须说出来）与翻转条件。

### 3.4 可借鉴之处

1. **小工具面 + 大目录。** 6 个模型工具，把 239 个 op 收进 `blender_op` 的 catalog；先 `catalog` 再执行，参数写错有提示。比直接给模型几十个散工具更容易发现、也更容易约束。dsh-blender-anything 已按同一思路只注册 4 个模型工具（`blender_anything_ingest` / `_plan` / `_run` / `_review`），没有独立 op 目录——这一「小工具面」思路的窄版。
2. **契约单一源、计数是事实。** `contracts/source` 生成 TS / Python 投影，计数写在文档里被测试锁定，改动要同步 catalog、锁、测试和迁移说明（`architecture.md:33-37`、`499-529`）。这些机制可缩放借鉴，不必照搬整套。
3. **「ok 不等于通过」的三态与强制门。** `verdict` 先于 `ok`；`degraded` 与失败不能混；`gate_*` 拦住未通过的交付。`review` 工具若只报布尔值会丢信息，三态 + 原因 + 缺口更诚实。
4. **证据分级与读图预算。** 先把「要测什么」变成可计算命题，L0 数值表不过关就不读图；读图前写断言、读图后写「看到 / 推断 / 判断不了」。这正好能补足 blender-anything 偏重人工读图、缺少成本控制的短板。
5. **假设驱动 + 可辨识性。** 把「不知道」变成 `unresolved` 与「还需要什么探针」，而不是随便选一个最像的值（`docs/假设驱动建模-cookbook.md:134-171`）。
6. **DSH 宿主集成细节。** `ctx.effect` 的生命周期管理、`ctx.inject(['skills'])` 的可选服务、`Config` schema、bundle patch 与 `doctor` 验收、bundled skill 的 rank 与降级路径——这些是 dsh-blender-anything 已采用并用自己的实现落地的接入约定（`src/index.js:41-48`、`src/skill.js:71-89`）。
7. **`ctx.inject` 式的优雅降级。** 没有 `skills` 服务时技能不注册但不崩；schema 不可用时工具面降级但 skill 仍可用。
8. **会话与作业的可靠性设计。** 写租约 / 写作用域 / `txn` 快照；job 状态、artifact 路径与 digest 回执（不回传像素数组）；超时、取消、进程树清理。
9. **多 Agent 分工先冻结规格。** `SKILL.md:57-87` 的 `spec.py` / manifest 冻结、写作用域、`asm_*` 连接图与门；这与 dsh-blender-anything 的 `plan` 的理念相通。

### 3.5 局限与成本

**体量本身就是约束**

- 约 10.5 万行产品代码、1,388 个受跟踪文件、5.4k 行文档、2.5k 行 CHANGELOG、12.5k 行 openspec、15 篇 ADR、大量生成文件与门禁。这套体系能维持一个 239 op 的平台，但对一个 4 工具的工作流插件是过重的模板。
- 文档量也高：`docs/操作教程.md` 单个文件约 13 万字节；`skills/blender-modeling/SKILL.md` 约 90 KB。对模型上下文是实打实的成本，也说明功能面的学习曲线。
- 依赖链多：DSH host 插件、Gateway、Blender addon、Python 领域库、可选 DNN / vision worker、虚拟显示辅助程序。

**环境与版本耦合**

- README 写明：Blender 4.2 LTS 是测试版本，4.x 可能可用，**5.x 尚未验证**（README:39）；addon 版本 2.1.1 / protocol 13；只支持随包 addon，旧的 MCP 桥必须停用；addon 升级需要重启 Blender，没有热重载（README:33、99）。
- GUI 优先意味着要有人开好 Blender、装 addon、点 Connect；无 GUI 时只有 `blender_run` 的无头 / 渲染路径，`blender_op` 的执行 op 需要 ready 的 GUI 会话（README:156-161、SKILL:34-39）。virtual-gui 是 Windows 默认 auto、Linux preview，且 `allowVirtualGui` 默认 false、需要人在 Presence tab 打开（README:171-173）。
- 对 DSH 版本有 peerDependencies 约束与「DSH 更新适配」文档，工具名与协议也有迁移史（`MIGRATIONS.md`）。这不是缺陷，但说明升级和兼容是持续成本。

**范围与定位**

- 它是通用建模 / 审计 / 装配 / 导出平台，不是「从参考视频重建」的流程：它有参考图量测（`img_digest` / `probe` / `measure` / `calib`）与 `qc_compare`，但没有基于视频的相机求解、摄影测量对齐或曝光拟合链路。拿它做 dsh-blender-anything 的目标，需要自己补完整个参考侧的工作流。
- `blender_op` 的 36 family / 239 op 很强，也意味着模型要先学会「先查目录」。把这么多能力讲清楚，依赖长 SKILL 与 `catalog` 纪律。
- 许可混合（host BSD-3-Clause、addon GPL-3.0-or-later、skill MIT，且分别带上游 MIT 归属）：复用它的一部分时先确认拿的是哪部分（见 §5）。

---

## 4. 对比与 dsh-blender-anything 的差异定位

### 4.1 三者对照

| 维度 | blender-anything | dsh-blender-plugin | dsh-blender-anything 0.1.0 |
|---|---|---|---|
| 宿主与分发 | Claude Code plugin / skill 目录；其余宿主未验证 | DSH bundle（npm）+ Blender addon zip + Gateway | DSH 原生 bundle，纯 ESM 无 build 步；无 addon、无 server、无 `dsh.client` |
| 模型接口 | 无工具注册，靠 SKILL 文本 + shell 命令 | 6 个模型工具 + 36 family / 239 op 目录 | 4 个模型工具：`blender_anything_ingest` / `_plan` / `_run` / `_review` + 1 个 bundled skill `blender-anything` |
| 参考输入 | 手机视频；已知尺寸、户型图、LiDAR / 摄影测量扫描（可选） | 参考图（`img_*`）、spec / manifest、模型文件 | 视频、图片、高分辨率静帧，可混用 |
| 核心方法 | 手工标记 → 约束联合求解 → 量测 → bpy 脚本 → 光色拟合 → 对比 | GUI 会话内 bpy + 契约 op（建模 / 审计 / 装配 / QC / gate） | ingest 抽帧 / 联系表 / 细节裁切 / 去重 → plan（证据 + 比例 + 部件）→ agent 写 `build.py` → 无头 Blender build / render → compare / status → export |
| 是否需要 GUI | 否；`blender -b` 后台跑，MCP 仅用于展示 | 默认 GUI 优先；无 GUI 退回 headless 作业 | 否；`blender -b --factory-startup`；预览是自动取景的 Workbench 图 |
| 证据与验收 | measured / estimated / guessed；stderr；WEAK DEPTH；SCALE IS A GUESS | 三态 verdict、L0–L3 读图纪律、可辨识性、gate、honest_limits | measured / estimated / guessed（plan 校验）；`scale.status` + `basis`；review 对比 + checklist；像素统计只称 heuristic diagnostics |
| 规模（粗算） | 12 个脚本约 1.4k 行；2 个合成样例 + 1 段真实片段 | 约 10.5 万行产品代码；1,388 个文件；55k 行测试 | src 13 个 JS 文件约 2.0k 行；3 个 Python 脚本约 3.0k 行；18 Node + 32 Python 测试（其中 Blender 5.2.1 的 11 项实测通过） |
| 许可 | MIT | BSD-3-Clause（host）/ GPL-3.0-or-later（addon）/ MIT（skill） | MIT |

### 4.2 0.1.0 的实现现状（已核实）

`dsh-blender-anything` v0.1.0（2026-12-18）已经是一个可安装的 DSH host bundle：没有浏览器 UI、server、遥测或网络客户端（`docs/architecture.md:1-3`）。`package.json` 的 `dsh.bundle.patch` 指向 `./cordis.patch.yml`，`engines.dsh` 为 `>=0.3.0-rc.3 <0.4.0-0`；入口 `src/index.js` 导出 `name`、`inject: ['tools']`、`Config`、`apply`，在 `apply()` 里用 `ctx.effect(() => ctx.tools.register(tool), ...)` 注册 4 个工具（`src/index.js:7-8`、`41-48`），并由 `registerBundledSkill` 通过 `ctx.inject(['skills'], ...)` 注册 1 个 bundled skill（provider `dsh-blender-anything`，rank 601，skill 名 `blender-anything`；`src/skill.js:44-89`、`src/constants.js:8-10`、`docs/architecture.md:45-53`）。`package.json` 没有 `dsh.client`，不提供自定义 Web 卡片；README 也写明这是「四工具 + 一 bundled skill」、无 GUI 面板、无网络客户端（README:16）。

四个工具（`README:94-103`；`src/tools.js:138-249`）：

| 工具 | 已实现的动作 | 主要产物 / 行为 |
|---|---|---|
| `blender_anything_ingest` | 建 / 扩项目；视频关键帧与联系表；图片索引；对高分辨率静帧做 2×2 重叠细节裁切；dHash 近似重复检测 | `references/reference.json`、`references/EVIDENCE.md`、`contact-sheets/`、`frames/`、`closeups/`；返回计数、sheet 路径与 next steps。默认每视频最多 12 帧；长边 ≥ `highResolutionMinEdge`（默认 1600）的静帧出 4 张 detail crops（`src/media.js`、`src/tools.js:139-152`、`docs/usage.md:103-108`） |
| `blender_anything_plan` | `save` / `get`：校验 `scale.status`（known / estimated / unknown）+ `basis`、evidence（id / source / observation / confidence）、parts（evidence 引用与 `dimensions_m` / `position_m` / `rotation_deg`） | 写 `plan.json` + `plan.md`；错误带字段路径；未知 source id 只给 warning；`measured` 但缺 `dimensions_m` 给 warning（`src/plan.js:48-125`、`:132-169`；`skills/blender-anything/references/plan-and-evidence.md:18-26`） |
| `blender_anything_run` | `doctor` / `build` / `render` / `export` | `build` 以 `blender -b --factory-startup --python-exit-code 1 -P scripts/ba_blender.py -- build ...` 从空场景用 `runpy` 执行 `build.py`（环境变量 `BA_PROJECT_DIR` / `BA_SCENE_PATH` / `BA_ITERATION`），保存 `scene.blend`、算 scene stats，再用临时正交相机自动取景渲染 Workbench 预览；`export` 写 `<slug>.blend`、`<slug>.glb`、`manifest.json`、`REPORT.md`。build 失败返回 `ok: false` + `logPath` / `logTail`，不抛错（`src/blender.js`、`docs/architecture.md:81-87`） |
| `blender_anything_review` | `compare` / `status` | `compare`：最多 6 对 reference / render 的并排 JPG + JSON（无 pairs 时出 render-only gallery）；`status`：evidence / plan / build / renders / comparison / deliverables 的 checklist 与下一个缺失步骤（`src/review.js`、`src/tools.js:232-246`） |

所有工具返回共享结构：`ok`、`summary`，以及可选的 `action` / `projectDir` / `nextSteps` / `warnings`，并允许工具自己的额外字段（`src/tools.js:11-22`、`docs/architecture.md:51`）。预期的工作流失败（如 build 非零退出）以 `ok: false` + log 路径返回；畸形输入才抛错（`README:103`）。项目状态写在 `<project_dir>/project.json`；目录布局包括 `references/`、`plan.json` / `plan.md`、`build.py`、`scene.blend`、`renders/iter-NN/`、`reviews/`、`runs/<runId>/`、`deliverables/`（`docs/architecture.md:55-79`）。

**配置**：`blenderPath`、`pythonPath`、`maxVideoFrames`（12）、`highResolutionMinEdge`（1600）、`blenderTimeoutSeconds`（480）、`renderSize`（800）、`renderViews`（默认 front, right, back, iso）。有 Schemastery 时 `Config` 给出 schema，`normalizeConfig` 无论有没有都再校验一次，非法值在加载时报出字段名（`src/index.js:25-35`、`docs/architecture.md:49`）。空路径按环境变量、PATH、项目 `.venv` 与常见安装位置发现（README:124-146）。

**规模**：`src/` 13 个 ESM JS 文件（约 2.0k 行）；`scripts/` 3 个 Python 脚本（`ba_media.py`、`ba_blender.py`、`ba_compare.py`，约 3.0k 行）；`skills/blender-anything/` 1 个 SKILL + 4 篇 reference + 1 个 build 模板；`tests/` 6 个 Node 测试文件（18 个测试）+ 3 个 Python 测试文件（32 个测试）+ 1 个 E2E 脚本（`docs/testing.md:16-26`）。相对于 dsh-blender-plugin 的 10.5 万行产品代码，这是几千行量级的窄实现。

### 4.3 验证状态与诚实边界

**验证记录**（2026-12-18，本地开发机；不是对所有环境的承诺；详见 `docs/verification.md`，发布前更新）：

- 环境：Windows 11、Node 24.15.0 / npm 11.12.1、DSH 0.3.0-rc.3（Desktop profile）、Blender 5.2.1 LTS、Python 3.12.10（`docs/verification.md:5-15`）。
- `npm test` — PASS：6 个 Node 测试文件 18 个测试全过；3 个 Python 测试文件 32 个测试全过（media 12、compare 9、blender 11），其中 11 个 Blender 测试在 Blender 5.2.1 上真实执行（未跳过）（`docs/verification.md:17-31`；`docs/testing.md:14`）。
- `npm run validate` — PASS：127 passed，0 failed（`docs/verification.md:33-38`）。
- `npm run test:e2e` — PASS：`tests/e2e/run-e2e.mjs` 用 4 个 DSH 工具定义走完 desk-lamp 示例：ingest 4 张图片（均 high-resolution）/ 1 段视频 / 4 帧 / 16 detail crops；plan 8 parts（1 measured、7 estimated、0 guessed）/ 6 evidence；build iteration 1（3 张预览、14 个对象、62,188 个三角形）；compare 3 对；export 写出 `.blend`、`.glb`（1,426.7 KiB）、`manifest.json`、`REPORT.md`；最终 status 全部为 true（`docs/verification.md:40-50`）。
- Live installed DSH session — PASS：`plugin_manager` 的 `install_bundle` 以 link 安装返回 `application: applied`、`enabled: true`、version `0.1.0`；`list_bundles` 显示该 profile bundle；skill 目录出现 `blender-anything` 且 `skill` 工具返回全文；4 个工具出现在 PTC 工具绑定里。随后 live 调用依次 `doctor` → `ingest` → `plan save` → `build` → `compare` → `export` → `status` 全部 `ok=true`（ingest 4 张图片、16 detail crops、4 帧；build iteration 1、4 张 800px 预览、14 个对象、62,188 个三角形；export GLB 1,426.7 KiB、无 warning；status 6 项 checklist 全 true）（`docs/verification.md:52-64`）。
- 显示资源：`npm run validate` 校验了 bundle manifest、`cordis.patch.yml`、locale、detail 文档、preview 与 icon（含 PNG 180×180 尺寸检查）（`docs/verification.md:66-70`）。

**仍未被验证的**（`docs/verification.md:70-81` 列出）：Linux / macOS 的端到端实跑（CI 只在 Ubuntu / Windows 跑单测与元数据校验，缺 Blender 时 Blender 测试跳过）；DSH 0.3.0-rc.3 之外的版本；任意用户参考上的模型质量（E2E 证明的是流水线，不是普适的重建精度）；浏览器里真实渲染的 Plugin Manager 详情页与上架后的 storefront 卡片。截至本文改稿时，GitHub Release 与 dsh-market 收录状态尚未核实。

**诚实的边界**（与 README 的 "What it is not" 和 `docs/architecture.md:93-99` 一致）：

- **不是摄影测量，不是相机求解。** 没有 SfM、相机位姿求解、分割或纹理重投影；也没有 blender-anything 里 `solve_scene.py` 的等价物。是 DSH 的模型读图，写 `build.py`，由读图模型或人判断「像不像」（README:150；`docs/usage.md:141-143`）。
- **不是一键，也不保证准确。** 它是 ingest → 读图 → plan → build → compare → 修改的纪律性循环（README:151）。不可见背面、内部、隐藏接头是 guessed；适合硬表面物体、家具、房间、立面、车辆与建筑，弱于植被、水、烟、人群、细布料与透明反射表面（`skills/blender-anything/SKILL.md:96-98`）。
- **不是 GUI 桥接。** 不装 Blender addon、不做视口串流；预览是自动取景的**正交 Workbench** 图，不是参考机位匹配（README:152；`docs/architecture.md:96`）。可选的 dsh-blender-plugin 只是交互式补充（README:49、152）。
- **没有遥测，没有网络客户端。** 参考素材留在项目目录；`build.py` 是任意本地 Python，以用户权限运行，要像审查生成代码一样审查它（README:153）。
- **host-only、无自定义 UI 卡片；单项目无锁**，不要在同一项目上并行跑两个 build 或 review（`docs/architecture.md:97-98`）。
- **依赖本地 Blender 与 Python。** Pillow、NumPy 必需，视频还需要 OpenCV；`doctor` 是 preflight（README:44-55；`docs/architecture.md:99`）。
- **没有精度数字可引用。** `review` 报告的 `mean_luma` / `contrast` / `mean_saturation` / `edge_density` / `mean_rgb` 只是像素启发式诊断，不是准确率；「像不像参考」由人或读图模型判定（`docs/usage.md:122`；README:111；`docs/testing.md:49`）。与 blender-anything 用求解器 stderr 表达的数值不确定度不是一回事。

### 4.4 与两个参考项目的关系

- **与 blender-anything：问题同源，方法不同。** 两者都从真实参考出发做 Blender 场景，也都把「证据 / 不确定性」放在产物里；blender-anything 用「先解相机、以求解器为度量」保证可信，dsh-blender-anything 用「证据化场景计划 + 同参考 compare + checklist」保证可检查（已实现于 `plan` / `review`）。后者没有 solver，因此不能引用 blender-anything 的误差 / 精度数字。
- **与 dsh-blender-plugin：同宿主，范围互补。** 两者都是 DSH bundle；README 明确 dsh-blender-plugin 是可选的交互式 GUI 工作流，Blender Anything 独立、不依赖它，二者可以装在同一个 profile（README:49、152）。工具与技能名不冲突（`blender_anything_*` / `blender-anything` 对 `blender_*` / `blender-modeling`）。不用 GUI 桥接是刻意选择而非缺陷；SKILL 也说明：若同时装了 dsh-blender-plugin，可用 `blender_rt_*` 做可选的实时检查，但可复现的真相源仍是 `build.py` + `scene.blend`（`SKILL.md:99`）。
- **借鉴方式**：优先借鉴机制与文档经验（证据分级、三态 verdict、读图预算、小工具面 + 目录、DSH 的 `ctx.effect` / `ctx.inject` 接入、bundle 声明），没有复制代码。当前 `NOTICE` 与 README 的 Credits 已记录这两个先行项目（见 §5.3）。

---

## 5. 许可证与署名

### 5.1 许可证一览

| 项目 / 组件 | 许可 | 版权与归属（按许可文件） |
|---|---|---|
| dsh-blender-anything | MIT | Copyright (c) 2026 wangxule（`LICENSE`） |
| TiElixir/blender-anything | MIT | Copyright (c) 2026 BLENDER-ANYTHING contributors；`.claude-plugin/plugin.json` 作者 TiElixir |
| dsh-blender-plugin —— host 插件（仓库根，`src/`、`runtime/`、`shared/` 等） | BSD 3-Clause | Copyright (c) 2026, sixtyseven67（`LICENSE`；`package.json` `license`） |
| dsh-blender-plugin —— `blender/addon/`（Blender 扩展） | GPL-3.0-or-later | Copyright (C) 2026 sixtyseven67 and contributors；衍生自 `ahujasid/blender-mcp`（MIT，Siddharth Ahuja），见 `blender/addon/NOTICE` |
| dsh-blender-plugin —— `skills/blender-modeling/` | MIT | Copyright (c) 2026 sixtyseven67；衍生自 `RobLe3/cc-blender-skill` 与 `arjun988/blender-skills`（均 MIT），见 `skills/blender-modeling/NOTICE.md` |

### 5.2 借鉴时需要守的规则

以下按许可证文本归纳，便于执行；不构成法律意见。

1. **MIT（blender-anything、dsh-blender-plugin 的 skill、上游 blender-mcp 等）**：在副本或实质性部分中保留版权声明与许可声明（`LICENSE` 全文或同等声明）。如果从 blender-anything 借用 solver 代码、文档段落或脚本，需保留 “Copyright (c) 2026 BLENDER-ANYTHING contributors” 与 MIT 许可文本，并说明改了哪里。
2. **BSD 3-Clause（dsh-blender-plugin host 插件）**：源码分发保留版权声明、条件列表与免责声明；二进制分发在文档 / 材料中复制这些内容；**不得用版权人或贡献者的名字为派生品背书**（第 3 条）。
3. **GPL-3.0-or-later（dsh-blender-plugin 的 Blender addon）**：若复制或分发其衍生代码，需要遵守 GPL 的源码提供、同许可与声明要求。dsh-blender-anything 当前没有 addon，也不以它为基础；最稳妥的做法是**不要复制 addon 代码**（只把其架构思想当作参考），除非有准备把相应部分按 GPL 兼容方式发布。
4. **思想、接口与工作流不受版权保护**：借鉴「证据三分」「三态 verdict」「读图 L0–L3」等概念与做法并独立实现，通常不触发代码许可义务；但在对外文档中注明灵感来源是专业惯例，也能避免归属争议。本文即采用这一做法。
5. **上游归属不可省**：dsh-blender-plugin 的 addon NOTICE 保留了 blender-mcp 的作者 Siddharth Ahuja 的 MIT 声明；skill NOTICE 列出了 RobLe3/cc-blender-skill、arjun988/blender-skills。若引用它们的内容，按原项目的 NOTICE 链保留并逐级传递。blender-anything 的 README 也致谢了灵感来源 REA（morluto/rea），并特别声明「无代码共享，无隶属关系」（README:188）。
6. **商标与名称**：Blender 是 Blender Foundation 的商标；blender-anything README 声明与 Blender Foundation 无隶属或背书（README:188）。dsh-blender-plugin 的 README 也写了 “Blender is a trademark of the Blender Foundation”（README:226）。dsh-blender-anything 应同样避免暗示被上述项目或 Blender Foundation 认可。

### 5.3 当前状态与署名

`dsh-blender-anything` 的 `NOTICE` 已写明：这是原创代码，不是 fork，设计参考了上述两个项目，**没有把它们的源码复制进本仓库**；并逐条列出借鉴的 ideas——blender-anything 的 reference-first workflow、measured / estimated / guessed 证据分级、视频帧与联系表、build-render-compare 循环、写明不确定项的交付报告；dsh-blender-plugin 的 DSH bundle 与 bundled-skill 接入方式、DSH 0.3 工具设计约定、低层 Blender 操作与高层工作流分离。README 的 "Credits and license" 给出同样说明（README:189-193）。

仓库的 `LICENSE` 是 MIT（Copyright (c) 2026 wangxule）；没有捆绑 addon 或第三方源码。本文引用两个项目的事实、数字与短句都注明了来源。

如果以后直接借用代码、脚本或大段文本，仍建议在 `NOTICE` 中逐条记录：来源仓库与 commit、被借用的文件或段落、许可证与版权声明、做了哪些修改，并附上对应许可证全文。当前 `NOTICE` 的写法可作为模板。

---

## 6. 参考来源

以下链接指向本次阅读的快照（GitHub 上同 commit 可复核）；行号以这些快照为准，上游后续提交可能改变行号与计数。dsh-blender-anything 部分使用仓库相对链接（0.1.0 工作树，2026-12-18）。

**dsh-blender-anything 0.1.0（本仓库，2026-12-18 工作树）**

- [README.md](../README.md) · [NOTICE](../NOTICE) · [LICENSE](../LICENSE)
- [docs/architecture.md](architecture.md) · [docs/testing.md](testing.md) · [docs/usage.md](usage.md) · [docs/verification.md](verification.md)（发布前更新）
- [skills/blender-anything/SKILL.md](../skills/blender-anything/SKILL.md) · [skills/blender-anything/references/plan-and-evidence.md](../skills/blender-anything/references/plan-and-evidence.md)
- [src/index.js](../src/index.js) · [src/tools.js](../src/tools.js) · [src/plan.js](../src/plan.js) · [src/skill.js](../src/skill.js) · [src/blender.js](../src/blender.js)
- [tests/e2e/run-e2e.mjs](../tests/e2e/run-e2e.mjs) · [.github/workflows/ci.yml](../.github/workflows/ci.yml)

**TiElixir/blender-anything（commit `4b9a32c`）**

- 仓库：<https://github.com/TiElixir/blender-anything/tree/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58>
- [README.md](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/README.md) · [LICENSE](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/LICENSE) · [.claude-plugin/plugin.json](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/.claude-plugin/plugin.json)
- [skills/blender-anything/SKILL.md](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/SKILL.md)
- [scripts/solve_scene.py](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/scripts/solve_scene.py) · [scripts/measure.py](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/scripts/measure.py) · [scripts/blender/kit.py](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/scripts/blender/kit.py)
- [references/scene-config.md](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/references/scene-config.md) · [references/scans.md](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/references/scans.md) · [references/light-and-materials.md](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/skills/blender-anything/references/light-and-materials.md)
- [examples/make_example.py](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/examples/make_example.py) · [tests/test_solver.py](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/tests/test_solver.py) · [.github/workflows/test.yml](https://github.com/TiElixir/blender-anything/blob/4b9a32cecbe3d54fe0fb719fca93b1558abc9f58/.github/workflows/test.yml)

**sixtysevenlf/dsh-blender-plugin（commit `c8d2475d`，`v3.1.0-alpha.1`）**

- 仓库：<https://github.com/sixtysevenlf/dsh-blender-plugin/tree/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a>
- [README.md](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/README.md) · [docs/architecture.md](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/docs/architecture.md) · [package.json](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/package.json)
- [LICENSE](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/LICENSE) · [blender/addon/LICENSE](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/blender/addon/LICENSE) · [blender/addon/NOTICE](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/blender/addon/NOTICE) · [skills/blender-modeling/NOTICE.md](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/skills/blender-modeling/NOTICE.md)
- [skills/blender-modeling/SKILL.md](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/skills/blender-modeling/SKILL.md) · [docs/证据分级与读图纪律.md](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/docs/%E8%AF%81%E6%8D%AE%E5%88%86%E7%BA%A7%E4%B8%8E%E8%AF%BB%E5%9B%BE%E7%BA%AA%E5%BE%8B.md) · [docs/假设驱动建模-cookbook.md](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/docs/%E5%81%87%E8%AE%BE%E9%A9%B1%E5%8A%A8%E5%BB%BA%E6%A8%A1-cookbook.md)
- [src/plugin.ts](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/src/plugin.ts) · [src/host/skill.ts](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/src/host/skill.ts) · [src/tools/index.ts](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/src/tools/index.ts) · [cordis.patch.yml](https://github.com/sixtysevenlf/dsh-blender-plugin/blob/c8d2475ddd301deaa9a3ec14a40f4b26d1f0069a/cordis.patch.yml)

**上游与关联项目**

- ahujasid/blender-mcp（MIT）：<https://github.com/ahujasid/blender-mcp>
- RobLe3/cc-blender-skill（MIT）：<https://github.com/RobLe3/cc-blender-skill>
- arjun988/blender-skills（MIT）：<https://github.com/arjun988/blender-skills>
- morluto/rea（blender-anything 的灵感来源，无代码共享）：<https://github.com/morluto/rea>
- Blender：<https://www.blender.org/>

本文涉及的参考项目元数据（stars、forks、许可证）来自 2026-12-18 的 GitHub API 读数；计数与行数来自同日的本地快照；dsh-blender-anything 的验证状态来自 `docs/verification.md`（发布前更新）。


## 7. 2026-12-18 第二轮调研：FFmpeg、Studio 与写实建模

第二轮只读调研的对象是 [blender-anything](https://github.com/TiElixir/blender-anything)（MIT，视频处理）与 [dsh-blender-studio](https://github.com/STARDUSTLC666/dsh-blender-studio)（MIT，v0.6.2），并检索了写实建模的外部资料。结论与路线见 [development-plan.md](development-plan.md)；许可边界也已补入 [NOTICE](../NOTICE)。

- 从 blender-anything 的 `frames.py` 学到的是「抽帧时间必须可验证」：用灰度 ramp 回归测试证明 frame k 的时间，再据此记录 `creation_time` / `color_transfer`。我们把它改写成我们自己的 ffmpeg 时间测试与元数据字段（没有复制其代码）。
- 从 dsh-blender-studio 只借了项目 timeline、build.py 快照/hash、stale 警告与「确定性验收预设」的设计方向。它的 UI、Live Bridge、模板/exemplar、DSH_KIT 与全局 recipe 库不进入本工程。
- 写实度按「先可测、再美化」排序：轮廓对比、Mesh QA、Lookdev 预设，之后是迭代协议与可选参考相机；外链与许可见 development-plan.md §4。GPL 工具（fSpy、mcp-for-blender、PyMeshLab 等）只作链接，不复制代码。
