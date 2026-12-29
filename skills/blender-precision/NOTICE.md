# NOTICE — 来源与许可

本目录（`blender-precision`）是 MIT 许可技能的派生作品，改编自 `dsh-blender-plugin` 随包的上游技能 `skills/blender-modeling`（Copyright © 2026 sixtyseven67，MIT；上游完整许可文本见同目录 [LICENSE](LICENSE)）。

本技能面向 `dsh-blender-anything` 的 headless 五工具工作流重写：工具说明已改为 `blender_anything_ingest` / `blender_anything_plan` / `blender_anything_engine` / `blender_anything_run` / `blender_anything_review`、`build.py` 的 `ba_precision` / `dsh_blender_runtime.kernel.kit` 入口与 `plan.contract`；本技能不依赖 GUI、Blender addon、Gateway 或任何交互式插件通道。

## 上游项目

1. **RobLe3/cc-blender-skill** — https://github.com/RobLe3/cc-blender-skill （MIT）
   上游技能 `blender-modeling` 的决策树、建模配方、关键坑、修改器栈序与症状表，以及 `references/overview.md`（上游对应 `modeling-overview.md`）均派生自该项目。

2. **arjun988/blender-skills** — https://github.com/arjun988/blender-skills （MIT）
   上游技能 `blender-modeling` 的六步总纲、集合结构、修改器栈哲学与规则、清理清单、MUST DO / MUST NOT DO 派生自该项目。

3. **dsh-blender-plugin（上游技能载体）** — https://github.com/sixtysevenlf/dsh-blender-plugin （技能目录 MIT，Copyright © 2026 sixtyseven67）
   本目录的方法论文档与 helper 取自该包 `skills/blender-modeling/`（2026-10 快照，3.1.0-alpha.2.1）；上游技能本身也是上述两个 MIT 项目的派生作品。

## 本地改动（dsh-blender-anything v0.8）

- **重写 `SKILL.md`**：改为本插件的精度方法技能（`blender-precision`），新增“工具与运行方式映射”、headless 复现边界、`plan calibrate/measure` 与 `plan.contract` 工作流；不再保留上游的 GUI 会话/插件算子说明。
- **改编方法文档**：`references/workflow.md`、`calibration.md`、`geometry.md`、`assembly.md`、`acceptance.md` 分别改写自上游的 `参考图通用还原SOP.md`、`multiview-calibration.md`、`曲面算法.md`、`实物建模实战.md`、`验收清单.md` 等；保留公式、阈值、流程与工程判断，去掉不适用于本插件的命令、插件安装与排障大段，并改写到本插件工具或 `build.py` 运行时入口。
- **helper 复制**：`helpers/contact_lines.py`、`joint_gaps.py`、`object_fit.py`、`plane_seat.py`、`saddle_joint.py`、`side_profile.py`、`shape_bands.py`、`clay_edges.py` 复制自上游 `skills/blender-modeling/references/`，保持其 `dsh_blender_runtime` imports 与只读/自动批准声明不变；新增 `helpers/README.md` 说明在本插件中的加载与使用方式。
- **未复制**：上游 `install.sh`、`HANDBOOK.md`、`README.md`、`shape-check.mjs`（绑定上游记录格式的 Node 检查器）、`modeling-overview.md`、`静态场景与摄影.md` 等与本次精度方法核心或本插件运行模型不直接匹配的文件未纳入；如需完整上游材料，请直接查阅上游项目并按各自许可以使用。
- **新增**：`LICENSE`（保留上游 MIT 全文与派生声明）与本 `NOTICE.md`（保留 RobLe3/cc-blender-skill、arjun988/blender-skills 与上游技能的来源与 MIT 声明，并记录本地修改）。

## 运行时依赖的许可提示

部分 helper 导入 `dsh_blender_runtime`（`dsh-blender-plugin` 的运行时，BSD-3-Clause，Copyright © 2026 sixtyseven67）。该运行时代码由 `dsh-blender-anything` 单独 vendored 到仓库根目录 `vendor/python/dsh_blender_runtime`，许可文本见 `vendor/licenses/dsh-blender-plugin.LICENSE`；它不属于本目录的 MIT 作品。helper 仅在用户已安装/启用本插件并由 `build.py` 加载时调用该运行时。

MIT 许可要求保留版权与许可声明；完整许可文本见本目录 [LICENSE](LICENSE)。本目录的本地改动同样以 MIT 提供。
