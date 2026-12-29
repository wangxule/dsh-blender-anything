# 团队交接与责任分工：handoff 与 ledger owner

本文面向 production 阶段的多角色/多人协作：如何用缺陷账本（ledger）的 `owner`/`part` 建立清晰责任面，如何用 `review action=handoff` 生成可验证的交接快照，以及接班人如何在不破坏证据链的前提下接手。流程与字段以 core 技能、`references/tool-reference.md` 和当前 `blender_anything_review` 实现为准；若宿主版本尚无 handoff 动作，用本文的降级流程手工生成同等信息的快照并注明。

## 1. 先有可交接的状态

交接不是把半成品文件夹一丢。生成快照前，项目应尽量处于可理解、可验证的状态：

- **构建一致**：实际构建脚本（`latestBuild.script`，可为自定义脚本；`review action=status` 的 `state.buildScript.path` 与实际脚本名一致）与最新成功 build 的 SHA-256 一致（`state.buildScript.changed` 不为 true）；
- **证据当前**：最近一次 build 封存的证据锁未过期；若改过 plan/输入/渲染，已重建、重渲、重比；
- **账本最新**：当前迭代已记录；已修复/已接受项更新了状态；未决 P0/P1 有 owner/part；
- **导出状态清楚**：有最新导出就记录路径与回读摘要；没导出或只导出了旧版本就明确说明，不要含糊；
- **限制已知**：未验证、估计/猜测、合同 `notHeld`、GLB 与 `.blend` 差异已写下。

如果状态本身是脏的（例如改完 `build.py` 没 build、或导出后改了被锁文件），先修状态，再交接；否则快照只会把混乱固化下来。

## 2. ledger 的 `owner` / `part`：让缺陷有主

`blender_anything_review {action: "ledger"}` 的缺陷字段：`priority`（P0–P3）、`observation`、`evidence` 必填；可选 `area`、`part`、`owner`、`status`（`open`/`fixed`/`accepted`）。

- **`part`**：缺陷所在的部件/区域（如 `base`、`shade`、`cable`、`lighting`、`GLB`），用于按模型区域聚合，也方便找到对应对象与证据；
- **`owner`**：负责推进该缺陷的人/角色/agent 名称（如 `modeler`、`materials`、`lighting`、`reviewer`、`delivery`），是协作标记，不会自动通知或锁定任务；
- **稳定 ID**：新缺陷省略 `id`，账本会分配跨轮永不复用的 `D-01`、`D-02`……；修复或接受时传已有 `id` + 要改的字段（如 `status: "fixed"`），**不要新建重复缺陷**；
- **轮次与注册表**：`iteration` 省略时默认最新 build 轮或上一轮 ledger + 1；同一迭代重记会替换该轮快照；`carry_forward: true` 会把所有当前未关闭的注册表缺陷复制进本轮快照；计数与 stop advice 始终看跨轮注册表；
- **证据**：每条新缺陷都要有 `evidence`，写对比图路径、具体渲染视图或审计回执；不要写“看起来不好”这种不可复查的描述；
- **不要手改** `reviews/iterations.json` 或注册表文件；用 ledger 动作维护，保持 ID 与历史可信。

### 责任切分建议

| 角色/owner | 典型负责范围 | 在账本里怎么体现 |
| --- | --- | --- |
| `modeler` | 主形、比例、分件、拓扑/倒角、接触关系 | P0/P1 造型/拓扑缺陷，`part` 指向部件 |
| `materials` | 材质类别、贴图/程序化、GLB 可移植材质 | P2/P3 材质/贴图缺陷，注明 `.blend` 与 GLB 差异 |
| `lighting` | 场景灯光/世界/lookdev/成片 | 灯光、构图、曝光类缺陷（不把灯光当几何证据） |
| `reviewer` | 独立 critic/视觉验收、合同与证据一致性 | 评审发现与证据缺口；不直接改构建产物 |
| `delivery` | export、回读、REPORT/manifest、交付说明、handoff | 导出警告、回读计数、交付文档与快照 |

一个人可以兼多个角色，但**每个未关闭 P0/P1 都应有明确 owner**；跨角色缺陷（如“材质需要改但几何也错”）拆成两条或在观察中写清边界，避免互相等待。多人/多 agent 同时工作时：同一时间只让一个人写 `build.py` 与执行 build/export，其他人先读 handoff + 当前状态；写范围重合时先协调再改，不要让两个导出/两次 build 互相覆盖证据。

## 3. `review action=handoff`：生成交接快照

当状态自洽后调用：

```text
blender_anything_review { "action": "handoff", "project_dir": "<absolute project dir>" }
```

它会：

- 在 `reviews/handoffs/` 下创建编号快照 `handoff-NN.json` 与同编号可读说明 `handoff-NN.md`（如 `handoff-01.json` / `handoff-01.md`）；
- 记录：项目/版本、当前迭代与最新 build、证据锁路径/哈希/迭代/runId 与 `evidenceCurrent`、`acceptance` 与 `contract` 结果、最新 review/critic/review-engine 检查、按 `owner` 与优先级排序的未关闭缺陷（含 `byOwner` 与 `unowned` 汇总）、关键产物与交付物路径/存在性/字节数/哈希（`plan`、**实际构建脚本**（含自定义路径及其哈希）、`scene.blend`、证据锁、账本、对比图/报告、`deliverables` 清单/报告/GLB 等；`__proto__`/`constructor` 等 owner 名保留为 JSON own key）、warnings、nextSteps 与 limits；
- 通过 `review` 工具调用会追加一条 `handoff` 时间线事件到 `project.json`；快照本身**不修改** `plan.json`、证据锁、渲染、`deliverables/` 或 ledger；它是只读状态的一份带哈希快照；
- 返回 `handoffId`、`handoffPath`、`markdownPath`、`openDefects`（总数/P0-P1/owner/unowned）、`summary`、`warnings` 与 `nextSteps`；
- 不声称超出已记录哈希的证据新鲜度：如果文件在快照后又被改动，哈希会不匹配，接班人必须按验证步骤发现并重建；
- 工具快照**没有独立的 `glbReadback` 字段**（只记录交付物路径/存在性/哈希与 status 警告）；若接手人需要回读细节，在交接消息或交付说明中补上最新 `export` 的 `glbReadback` 摘要（并注明来自哪次导出），不要声称它已写进 JSON 快照。

使用要点：

- 交接前先生成快照，**不要在生成后继续改被快照引用的文件**再声称是同一状态；改了就重新生成下一个编号快照；
- 旧快照保留为历史，不要覆盖或手改；需要补充说明可以另写消息/交接文档，但状态以快照 + 当前哈希为准；
- 若当前宿主版本的 review 工具**尚无 handoff 动作**，按第 5 节的降级清单手工生成快照，并注明“手工快照、时间、生成人”，不要伪称是工具生成的编号 handoff。

## 4. 交班与接班流程

### 4.1 交班人

1. 收拢状态：build/compare/ledger/export 完成到可交接的边界；确认没有未保存的脚本改动或未记录的缺陷；
2. 明确未关闭项：按 owner/优先级核对 P0/P1 是否有人接手；P2/P3 写入“可延后”说明；
3. 生成 `review action=handoff`，读取返回的 `handoffId`/`handoffPath`/`markdownPath` 与摘要，必要时先看 `handoff-NN.md` 是否准确反映了你知道的限制；
4. 在消息里给出：项目目录、`handoff-NN.md` 与 JSON 路径、当前迭代、未关闭 P0/P1 及 owner、最新 `glbReadback` 摘要（若已导出；工具快照本身不含此字段）、下一步建议、任何已知阻塞/环境要求（Blender/Python/ffmpeg、完整技能包环境变量等）；
5. 说明哪些文件不能手改、哪些操作需要重新 build/export、当前交付物是否是最新版本。

### 4.2 接班人

1. **先读再做**：读 `handoff-NN.md`、`plan.json`、`build.py` 顶部参数与最新 ledger；不要直接接着改 `scene.blend` 或交付物；
2. **验证哈希/状态**：用快照记录的路径与哈希核对关键文件，运行 `review action=status` 查看 `state.buildScript.changed`、证据锁、合同、`readyForExport`、latest review/critic、ledger stop advice 与 open P0/P1；
3. **确认版本**：检查 `project.json`/`reviews/`/`deliverables/` 是否与快照记录一致；若快照后文件变化，按 stale 处理：重建、重渲、重比，再继续；
4. **复跑验证命令**（见下节）；若环境不同（Blender/Python/依赖缺失），先解决环境再看视觉结果；
5. **领取/更新缺陷**：在 ledger 里认领或更新 owner，新发现新缺陷省略 id 新建，修好的用旧 id 更新状态；需要改 `build.py` 时确认没有其他人同时写；
6. **继续交付**：完成修改后按正常链路 build/render/compare/export，再生成新的 handoff 快照交给下一位或结束。

### 4.3 常用恢复/验证命令

以下命令按宿主实际工具名/路径执行（示例中的项目路径替换为真实绝对路径）：

```text
# 1) 状态与合同/证据/账本摘要
blender_anything_review { "action": "status", "project_dir": "<project>" }

# 2) 环境是否就绪（Blender/Python/ffmpeg/运行时）
blender_anything_run { "action": "doctor" }

# 3) 核对构建脚本与场景是否一致（看 state.buildScript.changed）
# 如需重建：
blender_anything_run { "action": "build", "project_dir": "<project>" }

# 4) 重新并排比较（示例：整体与细节）
blender_anything_review { "action": "compare", "project_dir": "<project>", "pairs": [
  { "reference": "image-01", "render": "iso", "label": "overview" },
  { "reference": "image-01-detail-01", "render": "front", "label": "detail" }
 ] }

# 5) 需要时重新导出并检查 glbReadback
blender_anything_run { "action": "export", "project_dir": "<project>" }

# 6) 下一个交接快照
blender_anything_review { "action": "handoff", "project_dir": "<project>" }
```

若使用本地 CLI/脚本，以项目内 `review-preset.json`/`review-recipe.json` 或团队约定为准；在交接前用 `dry_run: true` 检查流程，避免误覆盖。

## 5. 降级交接清单（宿主版本尚无 handoff 动作时）

按与工具快照相同的信息结构手工整理，并注明“手工快照 / 时间 / 生成人 / 未使用 review action=handoff”：

1. 项目目录、标题、最新迭代编号、最新成功 build 的 runId 与 `build.py` 哈希；
2. 证据锁路径、锁哈希、是否有 stale 警告；`state.buildScript.changed`；
3. `acceptance` 与 `contract`（若有）的逐项结果、`notHeld`、`readyForExport`；
4. 最新 compare/review 的 pairRefs、sheet 路径与报告；最新 critic/review-engine 检查（若有）；
5. 按 `owner`/优先级分组的未关闭缺陷（来自 ledger 注册表与最新轮次）、已接受项及理由；
6. 最新 export 与 `glbReadback` 摘要、交付物路径与哈希、已知警告；
7. 关键产物清单（plan、build.py、buildInputs、scene.blend、renders、reviews、deliverables）及哈希；
8. 未解决限制、估计/猜测/未验证项、下一步建议、恢复/验证命令、环境要求；
9. 交班人/接班人/时间与沟通记录。

这份手工清单可以保存为项目内 Markdown/JSON（如 `reviews/handoffs/manual-<timestamp>.md`），但不要伪装成 `handoff-NN.json` 结构；同时保留原始文件不变。

## 6. 交接消息模板

```text
项目：<project_dir>
快照：reviews/handoffs/handoff-NN.json / reviews/handoffs/handoff-NN.md（或手工快照路径）
当前状态：iter-NN；build 与脚本一致/不一致；证据锁 <hash>；合同 <通过/未通过/无>；交付物 <最新/未导出/过期>
未关闭优先项：
- [P0/P1] D-xx <观察>（owner: <角色>，part: <部件>，证据: <路径>）
- [P2/P3] D-yy ...（可延后原因）
下一步建议：<按优先级 1-3 条>
已知限制/阻塞：<环境、估计/猜测、GLB/材质差异、未验证项>
交接注意：改 plan/build.py/buildInputs/渲染后需重建/重渲/重比/重新导出；不要手改证据锁与交付物。
```

## 7. 交接自检

- [ ] 未关闭 P0/P1 都有 owner/part/证据；已修复/已接受项用旧 ID 更新了状态；
- [ ] 最新快照在最后一次文件改动之后生成，哈希/状态一致；旧快照保留不覆盖；
- [ ] 接班人已独立验证状态/哈希并复跑关键命令，而不是只读摘要；
- [ ] 交接说明了当前版本、未决项、限制、环境与复现命令；
- [ ] 没有手改 ledger、证据锁、渲染、交付物或 handoff 编号文件；没有把过期快照当最新状态。

