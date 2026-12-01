> **技术说明（面向开发者）**：安装、配置、接口、工具、测试与实现取舍都在这里。
> 想了解怎么用，请先看 [README](../README.md)。

# MedTech Radar · 医疗 × AI × 科技公众号推文助手

[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f)](LICENSE) [![DSH plugin](https://img.shields.io/badge/DSH-plugin-0b7285)](https://github.com/arduinochen/gzh-free-dsh-plugin)

> 仓库：https://github.com/arduinochen/gzh-free-dsh-plugin · 免费开源（MIT）

DSH 右侧栏插件（Host 半部 + 浏览器半部 + Agent 工具面 + 约束技能）。把一个「自动化科技资讯采集与内容生产系统」做成可日常运行的工作台：

```
信源采集 → 事件聚合 → 选题评分 → 深度调研 → 文章创作/排版 → 人工审查 → 发布 → 运营回填
```

对应设计文档的五个阶段：本插件已落地**采集 / 选题 / 调研**，第四阶段的排版与审核可用（基于 gzh-design-skill 的 9 套主题），第五阶段的运营回填是手动录入。

## 零、快速开始

```bash
# 1) 克隆到任意目录
git clone https://github.com/arduinochen/gzh-free-dsh-plugin.git dsh-medtech-radar

# 2) 挂进 DSH profile（以 desktop profile 为例，用软链便于改代码）
ln -s "$(pwd)/dsh-medtech-radar" ~/.dsh/profiles/desktop/node_modules/@local/dsh-medtech-radar

# 3) 在 profile 的 cordis.patch.yml 里插入插件
#    - insert:
#        - id: medtech-radar
#          name: '@local/dsh-medtech-radar'
#          config: { topicThreshold: 70 }

# 4) 重启 DSH，右侧栏标签条出现「MedTech Radar」
```

数据默认落在 `$DSH_HOME/gzh-radar/radar.json`；不需要额外数据库或服务端。

## 一、三个入口（右侧栏 Tab）

插件注册为 DSH **右侧栏 tab**（`sidebarRightTabs`），不占用左侧栏和主面板。九个旧页面合并成三个入口，主路径始终围绕同一篇文章：

| 入口 | 承载 | 默认展示 |
| --- | --- | --- |
| **发现** | 资讯 + 选题 + 雷达 | 精选（素材池评分 ≥60、同源最多 3 条，可切「全部素材」），卡片只有标题、推荐理由、来源时间和一个动作 |
| **我的文章** | 文章列表 + 资料准备 + 写作 + 检查 + 人工确认 + 排版导出 | 进行中的文章，每篇只显示一个当前阶段和一个下一步 |
| **设置** | 信源 + 评分配置 + 采集记录 | 运营数据作为次级入口折叠在最后 |

分数、评分拆解、关键词频次、漏斗统计默认不出现：权重与漏斗在「设置 → 评分配置」，关键词与事件在「发现 → 选题线索」折叠区。采集按钮只在发现页，采集记录在设置页；顶栏只留品牌与刷新。

### 一次完整的路径

```
发现（精选）→「写这篇」→ 选栏目 → POST /api/commission 派子 Agent（ctx.subagents.startActivation，delivery=caller）→ 子 Agent 写稿存盘 → 轮询 /api/commission 拿到 draftId → 同一页文章工作区
   ├─ 资料（折叠）：抓取/更新调研包，核对覆盖范围、结论、数据、局限
   ├─ 正文：Markdown 编辑 + 9 套主题实时预览（窄面板切「编辑 / 预览」）
   ├─ 检查：待处理问题优先列出，已通过项折叠
   ├─ 人工确认：就在文章底部提交 / 通过 / 退回
   └─ 导出：复制到公众号 / 下载 HTML →「标记已发布」是独立的后续动作
```

全程不跳到独立的调研页或审查页。选题与栏目在创建文章时设定一次，之后不再占用编辑器顶部；主题与署名会记住上次选择，切换主题只影响预览与导出，不重新生成正文。

### 当前阶段由真实状态推导

| 真实状态 | 显示阶段 | 下一步 |
| --- | --- | --- |
| 尚未提交确认 | 写作中 | 提交人工确认 |
| 选题审查 `pending` | 等待人工确认 | 在本文底部通过 / 退回 |
| 选题被人通过（`human(ui)`） | 待发布 | 标记已发布 |
| 选题审查 `rejected` | 已退回 | 按意见修改后重新提交 |
| `draft=approved` 但选题无人通过 | **状态不一致** | 查看确认记录（不隐藏、不伪造通过） |
| `published` | 已发布 | 回填运营数据 |

### 界面

**发现**：默认精选，卡片只留标题、推荐理由、来源时间与一个主动作。

![发现](screenshots/01-discover.png)

**写这篇**：栏目在创建时选一次，之后不再占编辑器顶部。

![选栏目](screenshots/02-create-picker.png)

**文章工作区（写作中）**：正文居中；资料 / 排版 / 文章设置 / 历史记录按需展开；检查项待处理优先。

![文章工作区](screenshots/03-workspace-writing.png)

**我的文章**：每篇一个阶段、一个下一步；异常状态如实列出。

![我的文章](screenshots/04-articles.png)

**文章工作区（待发布）**：主操作变成「标记已发布」，已通过的检查项折叠。

![待发布](screenshots/05-workspace-ready.png)

**人工确认**：提交后阶段转「等待人工确认」，通过 / 退回就在文章页内。

![人工确认](screenshots/07-workspace-confirm.png)

**设置**：信源、评分配置、采集记录；日常不需要进这里。

![设置](screenshots/06-settings.png)

六大栏目：医疗AI前沿、医疗黑科技、科研新发现、医疗器械创新、医疗科技商业、开源与技术。

## 二、Agent 工具（36 个）

Host 半部通过 `ctx.tools.register` 暴露工具，Agent 可以直接完成工作台里绝大部分操作。工具名统一 `medtech_*` 前缀。

**只读**

| 工具 | 说明 |
| --- | --- |
| `medtech_overview` | 总览：素材/选题/草稿/审查数量、漏斗、信源健康度、上次采集 |
| `medtech_list_items` / `medtech_get_item` | 素材列表（栏目/关键词/最低分/分页）与单条全文 |
| `medtech_list_sources` | 信源状态（启用、上次结果、错误、间隔） |
| `medtech_list_events` / `medtech_keyword_heat` | 事件聚合、热点词 |
| `medtech_list_topics` / `medtech_get_topic` | 选题池与单条选题（含六维拆解、审查状态） |
| `medtech_list_research` / `medtech_get_research` | 调研包（含可复制提示词） |
| `medtech_list_drafts` / `medtech_get_draft` | 草稿全文、审查状态、`canPublish` |
| `medtech_list_reviews` / `medtech_get_review` | 审查队列与审查内容 |
| `medtech_list_columns` | 六个栏目及文章骨架 |

**写入（全部受审查规则约束）**

| 工具 | 说明 |
| --- | --- |
| `medtech_collect` | 跑采集（自动评分、把高分素材放进选题池） |
| `medtech_add_source` / `medtech_set_source_enabled` / `medtech_test_source` / `medtech_remove_source` | 信源管理 |
| `medtech_topic_action` | select / drop / restore；**select 自动创建选题审查** |
| `medtech_set_weights` | 调六维权重并重算 |
| `medtech_create_research` | 生成调研包；**自动创建调研审查** |
| `medtech_generate_draft` | 生成中文骨架初稿；**自动创建草稿审查**（缺调研包时补抓并同样送审） |
| `medtech_save_draft` | 保存编辑；**自动重新送审，旧审批失效** |
| `medtech_submit_review` | 手动补送审（topic / research / draft） |
| `medtech_publish_draft` | 标记发布；**必须存在有效人工审批**，否则报错 |
| `medtech_record_metrics` | 回填运营数据（只能用人给的数字） |

## 三、人工审查闸门（只有选题要审）

只有一道闸门：**选题**（2026-11-30 起；调研包与初稿默认不再需要人审）。Agent 只有提交权，没有审批权。

- 没有任何工具能改审查结论；`review.decide` 只存在于面板调用的内部 API 里，记录 `decidedBy: 'human(ui)'`。
- 发布的硬闸门：`approvalForPublish` 要求**该稿所属选题**存在 `decidedBy === 'human(ui)'` 的通过记录；编辑草稿不会让选题审批失效。
- 界面合并没有放宽闸门：文章内嵌的「提交 / 通过 / 退回」调用的仍是同一个 `review` 接口。
- 即便绕过工具直接调 HTTP 接口，服务端也会拒绝 `approved / published`（浏览器访问本身也已被 DSH 禁用，`curl` 返回 403）。

## 四、约束技能

`~/.dsh/skills/medtech-radar/SKILL.md`（已注册进技能目录，Agent 可加载）。内容：

- 工作流：总览 → 候选 → 选题（🚦）→ 调研（🚦）→ 初稿（🚦）→ 排版 → 发布 → 复盘；
- 每道闸门的标准话术：送审了什么、人去哪里审、这次重点看什么；
- 禁止清单：假设已通过、滥用 bash 改数据、编造数据/来源、预印本当定论、批量送审；
- 汇报模板：候选清单、调研摘要、成稿说明、收尾。

## 五、信源（内置 28 条，默认启用 23 条）

| 组 | 信源 |
| --- | --- |
| 论文 / 预印本 | Nature Medicine、Nature Biomedical Engineering、Lancet Digital Health、Science News、PubMed（2 组检索）、Europe PMC、bioRxiv、arXiv、npj Digital Medicine（默认停用，避免与 PubMed 重复） |
| 海外媒体 | MIT Technology Review、TechCrunch、STAT News、MedTech Dive、**Fierce Healthcare**（新增：医院与数字医疗落地） |
| 高校 / 机构 | **MIT News · 医疗器械**（新增）、**NIH NIBIB · Newsroom**（新增）、Google Research、DeepMind、NVIDIA、Microsoft Research |
| 监管 / 临床 | FDA AI 器械清单（网页已 404，停用）、openFDA 510(k)、ClinicalTrials.gov、**NMPA**（412 反爬，停用）、**CMDE**（202 挑战页，停用） |
| 开源社区 | Hacker News、GitHub 医疗 AI |

### 信源接入规则（四条）

1. **新闻用来发现选题，关键结论回原始资料核实。** 大学新闻稿也不能代替论文。
2. **同一成果合并展示。** 论文、大学报道、媒体报道作为同一选题的多个来源（事件聚合按术语重叠合并，素材保留各自来源）。
3. **区分新发布与新采集。** 素材卡显示「发表 X」；来源没有单条发布时间（如 NIBIB 的 RSS 只有整站 `lastBuildDate`）时显示「发表时间未知」，不把今天抓到当成今天发布。
4. **精选做来源多样性。** 同一来源最多 3 条，素材不够不硬凑。精选从**素材池**按评分取（≥60），新闻源才进得了首页；分数只用于排序，**所有素材都可直接写**——素材未入选题池时，`topic` 接口的 `create` 动作会按需建一条（字段与自动入池一致）。

> 接入前逐个实测：MIT News、NIBIB、Fierce Healthcare 的 RSS 可用，能解析标题 / 日期 / 摘要；NMPA 返回 412、CMDE 返回 202 挑战页、FDA 列表页新旧地址都 404，这三条已停用并在 `note` 里写明原因。npj Digital Medicine 的 RSS 可解析（RDF 格式），默认停用，启用前应先做 DOI 去重。

## 六、机制与取舍

- **确定性采集优先**：能用一个 HTTP 请求和一次 XML/JSON 解析拿到的，不交给模型。
- **去重**：标题归一化后建索引；**事件聚合**：按术语重叠合并同一成果的多篇报道。
- **六维评分**（权重可调）：传播 25 / 创新 20 / 可信 20 / 时效 15 / 契合 10 / 差异 10；预印本 −15、夸大用语 −22。
- **调研只抽取可核查事实**，不生成推断；**草稿是中文骨架 + 原文证据分层**，缺证据写【待补】。

## 七、安装（已装入 `desktop` profile）

1. profile 依赖（`~/.dsh/profiles/desktop/package.json`）：
   `"@local/dsh-medtech-radar": "link:/home/cjf/code/dsh/gzh/dsh-medtech-radar"`
2. 软链：`~/.dsh/profiles/desktop/node_modules/@local/dsh-medtech-radar → 插件目录`
3. 用户 patch 层（`~/.dsh/profiles/desktop/cordis.patch.yml`，热加载）：
   ```yaml
   - insert:
       - id: medtech-radar
         name: '@local/dsh-medtech-radar'
   ```

卸载删这三处即可；数据保留在 `~/.dsh/gzh-radar/radar.json`。

## 八、数据与接口

- 数据文件：`$DSH_HOME/gzh-radar/radar.json`（原子写入、去抖 500ms）
- 表：`sources`、`items`、`events`、`topics`、`research`、`drafts`、`metrics`、**`reviews`**、`keywords`
- Host API（面板使用）：`state`、`collect`、`source`、`topic`（含 `create`：为任意素材按需建选题）、`research`、`research/view`、`draft`、`draft/save`、`draft/status`、`metrics`、**`review`**

## 九、配置

`Config`（Schemastery，拿不到时退化为内联默认值）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `dataDir` | `''` | 数据目录（默认 $DSH_HOME/gzh-radar） |
| `autoCollect` | `true` | 定时采集 |
| `intervalMinutes` | `60` | 后台轮询间隔 |
| `maxItemsPerSource` | `20` | 单源单次最多入库 |
| `requestTimeoutMs` | `20000` | HTTP 超时（Abort 自动重试一次） |
| `githubToken` | `''` | 未配置时 GitHub 受匿名限流 |
| `initialCollectDelayMs` | `15000` | 启动后首次采集延迟 |
| `topicThreshold` | `75` | 自动进选题池分数线 |

## 十、测试

```bash
cd /home/cjf/code/dsh/gzh/dsh-medtech-radar
node test/render-test.mjs     # 无头渲染 / 主题 / leaf / 红线 / 右侧栏注册（66 项）
node test/host-api-test.mjs   # 假 ctx 挂路由：状态→采集→选题→调研→草稿→发布→指标（25 项）
node test/tools-test.mjs      # 工具面 + 审查闸门：未审不能发、选题通过后可发、退回（39 项）
node test/host-test.mjs       # 真实网络采集 → 评分 → 调研 → 草稿
```

## 十之零、证据与覆盖范围（2026-11-30 第三版）

调研包开始记录「材料能支持到哪一步」，避免把「没抓到」当成「原文没报告」：

| 字段 | 含义 |
| --- | --- |
| `coverage` | `page-extract` / `summary-only` / `empty`，表示抓到了网页正文、只有摘要，还是什么都没有 |
| `coverageNote` | 人话说明当前覆盖范围与不可断言的内容；面板调研详情里直接展示 |
| `evidence` | 每条摘录的出处定位（类型、来源、句子），摘录本身标注「自动筛选候选句，未核验上下文」 |

配套写作规则（`lib/research.js` 的写作要求 5–10 条）：区分来源事实 / 作者解释 / 跨研究推断；核心证据不足先补查，补不到就换素材或缩题；【待补】只留内部草稿，交付前清理并单列编辑待办；数字核对样本、分母、单位与条件，百分比与百分点分开；趋势稿的支点由证据决定，没依据不编年份。

风格检测降级为「参考」：`medtech_humanize_check` 的分数不再代表可发布，也不再是送审阈值。

## 十之一、配图链路（2026-11-30 第二版，含失效修复）

| 层级 | 来源 | 实测结果 |
| --- | --- | --- |
| 1 | 原文页 og:image / twitter:image | 媒体站（TechCrunch / MIT TR / STAT）可用；PubMed 203 cookie 墙、MDPI 403、Springer 反爬页、Nature idp 拦截 |
| 2 | Openverse（`api.openverse.org`，只取 cc0/pdm/by） | 可用；偶发 SSL 抖动，已加 2 次重试 |
| 3 | Wikimedia Commons（做相关性过滤） | 可用；但必须过滤，否则「搜 patient 出军队照片」 |

**已删除的层级**：Europe PMC 全文图片。实测 `europepmc.org/articles/PMCxxx/bin/xxx` 与 PMC 的 `/bin/` 路径全部 403/404，文章页本身也 403 —— 构造出来的地址是死链，写在正文里等于给读者一个打不开的图。

三条加固：

1. **地址验证**：每个候选图都要先真实请求一次，2xx 且 `content-type: image/*` 才允许返回（`validateImageUrl`）。
2. **相关性过滤**：Commons 的命中至少要有 75% 的检索词出现在文件名里；只共享 learning/patient 这类通用词不算。
3. **领域词表**：按标题识别主题再检索（breast ultrasound / chest x-ray / radiotherapy / graphene / CRISPR…），比照抄标题词准得多——照抄会得到「wearable → IoT 会议合影」。

写入正文：`medtech_fetch_images`（取图并缓存到素材）、`medtech_attach_images`（把图插进已有草稿，支持 itemIds 或 imageUrl，幂等）、`medtech_generate_draft`（出稿时自动插图）、`medtech_save_draft`（返回 `images` 计数与 `imageWarning`）。插入用 `insertImageBlock`，默认位置在导语之后，同时写「配图：署名 · 授权 · 来源页」一行；原媒体图会附版权提醒。

交付约定：草稿没有图时，要么用 attach 补，要么在交付里明确说明为什么这篇没有图；不允许悄悄交付无图稿。

## 十之二、审查规则（2026-11-30 起：只有选题要审）

| 环节 | 是否要人审 | 说明 |
| --- | --- | --- |
| 选题 select | **要** | 唯一闸门。`medtech_topic_action select` 或面板点「选中」都会创建选题审查，人点通过才算数 |
| 调研包 | 不要 | `reviewResearch=false`（默认）。需要复核时把配置打开，或手动 `medtech_submit_review` |
| 初稿 / 编辑 | 不要 | `reviewDraft=false`（默认）。编辑不再让审批失效，也不再自动重新送审 |
| 发布 | 看选题 | `canPublish` = 该草稿所属选题有人工通过记录；政策切换前的人审草稿记录作为兼容保留 |

配置项：`reviewResearch` / `reviewDraft`（`cordis.patch.yml` 里 medtech-radar 的 config），默认都是 `false`；改成 `true` 可退回旧的三道闸门。

写作提示词在 `lib/research.js` 的 `写作要求` 里同步固化了两条禁令：不写编辑过程（为什么没选别的候选、我是怎么筛的）、不用通用方法论凑字数。

## 十一、已知限制

- 中文成稿没有内置翻译/生成：初稿是中文骨架 + 原文引用，交给模型或编辑改写（复制调研包提示词）。
- 国内平台没有内置 RSS，需在「信源 → 添加信源」用 RSSHub / 网页监控自行接入。
- arXiv 偶发 429、FDA 偶发 404（源站限流），失败记录在信源状态里，下轮重试。
- 视觉/语义去重（embedding）未接入：目前是标题归一化 + 术语重叠。
- 运营分析是手动回填；公众号后台数据接口未接。
- 排版产物适配微信编辑器：内联样式 + `<span leaf="">`，无 `<div>/class/id/position/grid`。
- 稿件里图片是外链（Wikimedia / Openverse / 原媒体 / GitHub 社交卡），微信编辑器不会自动搬运，复制后需要手动上传。
- 发布许可默认只看选题：已通过的稿子再次编辑不会重新进审查（2026-11-30 用户要求），编辑风险由发布者承担。

## 十二、下一步

1. embedding 去重与事件聚类。
2. 把人审查结论回写成「选题策略/权重」的反馈（第五阶段闭环）。
3. 国内信源（RSSHub）与公众号后台数据回流。
