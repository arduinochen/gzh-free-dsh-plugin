# MedTech Radar · 医疗 × AI × 科技公众号推文助手

[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f)](LICENSE) [![DSH plugin](https://img.shields.io/badge/DSH-plugin-0b7285)](https://github.com/arduinochen/gzh-free-dsh-plugin)

> 仓库：https://github.com/arduinochen/gzh-free-dsh-plugin · 免费开源（MIT）

DSH 侧边栏插件（Host 半部 + 浏览器半部 + Agent 工具面 + 约束技能）。把一个「自动化科技资讯采集与内容生产系统」做成可日常运行的工作台：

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

# 4) 重启 DSH，侧边栏出现「MedTech Radar」
```

数据默认落在 `$DSH_HOME/gzh-radar/radar.json`；不需要额外数据库或服务端。

## 一、九个模块（侧边栏 → MedTech Radar）

| 模块 | 能做什么 |
| --- | --- |
| 资讯 | 每日素材流：分类筛选、关键词搜索、评分、展开摘要、加入选题、打开原文 |
| 选题 | 采集漏斗、六维权重滑杆、候选/已选/写作/已弃分组、选中/丢弃/调研/生成初稿 |
| 调研 | 抓原文 → 抽关键结论、含数字的数据点、局限性、相关报道，生成可复制提示词 |
| 创作 | 选题 + 栏目 + 主题 + 署名 → 中文骨架初稿 → Markdown 编辑 + 9 套主题实时预览 → 复制/下载 |
| 文章 | 草稿列表、状态流转（草稿/待审/已通过/已发布）、发布前审核清单 |
| **审查** | **人工审查队列：Agent 提交的选题/调研/草稿都在这里，只有人能点「通过 / 退回」** |
| 雷达 | 高频技术名词热度、事件聚合 |
| 信源 | 23 条内置信源（启用/停用/测试/删除/新增），按六大栏目分组 |
| 分析 | 采集历史、已发布文章的阅读/点赞/分享/收藏回填 |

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

三道闸门：**选题 → 调研包 → 初稿**。Agent 只有提交权，没有审批权。

- 没有任何工具能改审查结论；`review.decide` 只存在于面板调用的内部 API 里，记录 `decidedBy: 'human(ui)'`。
- 草稿的「发布」是硬闸门：必须存在**审查通过时间 ≥ 草稿最后修改时间**的审批记录。编辑草稿会自动让旧审批失效并重新送审。
- 即便绕过工具直接调 HTTP 接口，服务端也会拒绝 `approved / published`（浏览器访问本身也已被 DSH 禁用，`curl` 返回 403）。

## 四、约束技能

`~/.dsh/skills/medtech-radar/SKILL.md`（已注册进技能目录，Agent 可加载）。内容：

- 工作流：总览 → 候选 → 选题（🚦）→ 调研（🚦）→ 初稿（🚦）→ 排版 → 发布 → 复盘；
- 每道闸门的标准话术：送审了什么、人去哪里审、这次重点看什么；
- 禁止清单：假设已通过、滥用 bash 改数据、编造数据/来源、预印本当定论、批量送审；
- 汇报模板：候选清单、调研摘要、成稿说明、收尾。

## 五、信源（内置 23 条，默认启用 19 条；FDA 网页已停用，官方数据走 openFDA）

- **论文/预印本**：Nature Medicine、Nature BME、Lancet Digital Health、Science News、PubMed（2 组检索）、Europe PMC、bioRxiv、arXiv
- **海外媒体**：MIT Technology Review、TechCrunch、STAT News、MedTech Dive
- **企业与机构**：Google Research、DeepMind、NVIDIA、Microsoft Research
- **监管/临床**：FDA AI 医疗器械清单（网页变化监控）、ClinicalTrials.gov、openFDA、NMPA
- **开源社区**：Hacker News、GitHub 医疗 AI

ClinicalTrials.gov / openFDA 在当前网络下 TLS 受限，默认停用；NMPA 反爬较严，默认停用。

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
- Host API（面板使用）：`state`、`collect`、`source`、`topic`、`research`、`research/view`、`draft`、`draft/save`、`draft/status`、`metrics`、**`review`**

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
node test/render-test.mjs     # 无头渲染：6 主题 / leaf / 红线 / 槽位（43 项）
node test/host-api-test.mjs   # 假 ctx 挂路由：状态→采集→选题→调研→草稿→发布→指标（20 项）
node test/tools-test.mjs      # 工具面 + 审查闸门：未审不能发、编辑后失效、退回（32 项）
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
