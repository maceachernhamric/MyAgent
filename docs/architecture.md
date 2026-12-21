# 系统架构与技术栈

## 技术栈总览

| 层级 | 主要技术 | 版本 / 说明 |
| --- | --- | --- |
| 前端框架 | React, TypeScript | React `^19.0.1`, TypeScript `^7.0.2` |
| 构建工具 | Vite, `@vitejs/plugin-react` | Vite `^8.3.0` |
| 样式方案 | Tailwind CSS v4, `@tailwindcss/vite` | CSS 变量与 `dark` 类切换浅/深色主题 |
| 图标与渲染 | `lucide-react`, `react-markdown`, `remark-gfm`, `recharts` | Markdown/GFM 表格渲染、趋势与费用图表 |
| 后端服务 | Express, `tsx`, `dotenv` | 单入口 `server.ts`，开发态挂载 `vite.middlewares`，生产态托管 `dist/` |
| AI SDK | `@google/genai` | Interactions API (`ai.interactions.create`) |
| 身份与数据库 | Firebase Auth (Google), Cloud Firestore | 命名数据库（由 `firebase-applet-config.json` 指定 `firestoreDatabaseId`） |
| 规则校验 | ESLint, `@firebase/eslint-plugin-security-rules` | 校验 `firestore.rules` |

## 总体架构

```text
+-----------------------------------------------------------------------+
|                         浏览器（React 19 SPA）                         |
|  Auth Gate · ⌘K CommandPalette · Unified Settings & Backup · Theme    |
|  Collapsible Sidebar (w-60 / w-16) · 7 大工作台视图                    |
|  - AgentsView / AgentEditorDrawer（配置、Harness 护栏、版本快照 Diff） |
|  - WorkflowsView / WorkflowCanvas（DAG 画布、小地图、批量执行、Diff）   |
|  - PlaygroundView（流式对话、斜杠指令、Arena、JSON 模式、上下文压缩）   |
|  - EvalsView（混合/AI/关键词评测、AI 诊断、A/B 对比、MD 报告导出）      |
|  - KnowledgeView（上传、URL 抓取、切片调优、沙盒、一键生成评测问答）     |
|  - ToolsView（关键词/类型筛选、Webhook 联调、cURL 导入）                |
|  - RunsView（执行日志、Token 费用看板、预算告警、CSV 导出）              |
+-------------------+-----------------------------------+---------------+
                    |                                   |
        Firebase Web SDK                        HTTP / SSE (/api/*)
    （直接读写，受 firestore.rules 保护）      （密钥仅保存在服务端环境变量）
                    |                                   |
                    v                                   v
+-----------------------------------+   +-------------------------------+
|        Firebase Cloud             |   |      Express server.ts        |
|  - Google Authentication          |   |  - executeAgentLoop + Harness |
|  - Firestore Enterprise           |   |    (轮次/超时/防死循环/重试/  |
|    12 个集合 / 子集合              |   |     引用约束/校验门 Evaluator) |
+-----------------------------------+   |  - DAG 并行与分支工作流引擎    |
                                        |  - 智能分段检索 (kbRetrieval)  |
                                        |  - 自定义 Webhook 安全代理     |
                                        |  - PDF 解析 / URL 正文抓取     |
                                        |  - 评测判分 / AI 诊断 / 音频   |
                                        +---------------+---------------+
                                                        |
                                            @google/genai Interactions
                                                        |
                                                        v
                                        +-------------------------------+
                                        |   Gemini Helium / Flash Lite  |
                                        |   (google_search/url_context) |
                                        +-------------------------------+
```

## 目录结构

```text
/
├── server.ts                       # Express 后端入口：API、SSE、Agent Harness 循环、DAG 工作流、音频与评测
├── firebase-blueprint.json         # Firestore 实体 Schema 与路径定义（单一事实来源）
├── firestore.rules                 # Firestore 安全规则（严格按 ownerId / userId 隔离）
├── firebase-applet-config.json     # Firebase 客户端配置与命名数据库 ID
├── metadata.json                   # 应用名称、描述与服务端 Gemini 能力声明
├── .env.example                    # 环境变量模板
├── package.json                    # 依赖与脚本
├── eslint.config.mjs               # ESLint 配置（含 Firestore 安全规则插件）
├── docs/                           # 项目文档
└── src/
    ├── main.tsx                    # React 入口
    ├── App.tsx                     # 鉴权门禁、全局状态、CRUD、SSE 调度、可折叠侧栏与设置抽屉
    ├── index.css                   # Tailwind v4 导入与 Markdown 样式
    ├── types/
    │   └── agent.ts                # 全站共享 TypeScript 类型定义
    ├── lib/
    │   ├── agentHarness.ts         # Agent Harness 配置模型、4 套预设、归一化与本地持久化事件总线
    │   ├── configPortability.ts    # Agent / 工作流 / 评测集单模块 JSON 导入导出
    │   ├── curlParser.ts           # cURL 命令解析器（支持一键导入自定义 Webhook 工具）
    │   ├── firebase.ts             # Firebase App / Auth / Firestore 初始化
    │   ├── firestoreService.ts     # Firestore 全部集合的 CRUD 与查询封装
    │   ├── kbRetrieval.ts          # 前后端共享纯 TS 分段切片（含可调重叠）、相关性打分与安全高亮
    │   ├── promptTemplates.ts      # 带 {{var:default}} 变量的提示词模板库存储
    │   ├── sse.ts                  # 基于 fetch 的 POST SSE 流解析器（支持 AbortSignal）
    │   ├── textDiff.ts             # 提示词与输出逐行 Diff 计算
    │   ├── tokenCost.ts            # Token 估算、模型单价表、USD/CNY 费用换算与格式化
    │   ├── toolsCatalog.ts         # 内置工具目录、模型选项、预设模板与字段长度常量 LIMITS
    │   ├── workflowExport.ts       # 工作流拓扑导出 SVG / PNG
    │   ├── workflowGraph.ts        # DAG 合法性校验、拓扑层级、自动布局与位置计算
    │   ├── workflowTemplates.ts    # 工作流预置拓扑模板
    │   ├── workspaceBackup.ts      # 全工作区 JSON 备份打包与安全追加恢复
    │   └── workspaceSettings.ts    # 全局默认参数、KB 切分参数、费用单价与预算告警设置
    └── components/
        ├── LandingView.tsx         # 未登录着陆页与 Google 登录入口
        ├── AgentsView.tsx          # Agent 列表、模板导入、内联 Token/费用与密度切换
        ├── AgentEditorDrawer.tsx   # Agent 侧滑编辑器（基础配置 / Harness 护栏 / 版本历史 Diff）
        ├── AgentHarnessPanel.tsx   # Agent Harness 运行时护栏配置面板
        ├── AgentAvatar.tsx         # Agent 头像渲染
        ├── WorkflowsView.tsx       # 工作流编排、历史回放、A/B Diff 与批量执行入口
        ├── WorkflowCanvas.tsx      # 可视化 DAG 画布（全屏、精简节点、磁吸对齐、交互小地图）
        ├── WorkflowBatchModal.tsx  # 多任务顺序批量执行与 CSV 汇总表导出弹窗
        ├── WorkflowRunDiffModal.tsx# 历史工作流输出双次并排 Diff 对比弹窗
        ├── PlaygroundView.tsx      # 多轮流式调试台、斜杠指令菜单、JSON 模式、Harness 状态与轨迹面板
        ├── ArenaComparePanel.tsx   # 同题双 Agent / 双模型并排对比面板
        ├── ContextCompressModal.tsx# 早期对话压缩摘要记忆弹窗（含本地规则兜底）
        ├── PromptTemplateDrawer.tsx# 表单化变量模板库抽屉
        ├── EvalsView.tsx           # 评测集管理、回归评测、AI 诊断、运行对比与 MD 报告导出
        ├── KnowledgeView.tsx       # 知识库 CRUD、拖拽上传、URL 抓取、标签筛选、切片预览与沙盒
        ├── KnowledgeEvalGenModal.tsx # 基于知识库文档一键生成评测问答弹窗（含本地规则兜底）
        ├── ToolsView.tsx           # 工具中心、搜索/类型筛选、Webhook 联调与 cURL 导入
        ├── RunsView.tsx            # 运行记录、Token/费用看板、预算告警、CSV 导出与密度切换
        ├── SettingsDrawer.tsx      # 统一工作区设置、单价/预算配置与全量备份恢复抽屉
        ├── CommandPalette.tsx      # ⌘K 全局命令面板
        └── ErrorBoundary.tsx       # 全局错误边界
```

## 核心执行流程

### 1. Agent Harness 运行时护栏（`executeAgentLoop`）

在 `server.ts` 中，单次 Agent 推理遵循 **「Model + Harness」** 执行管线：

1. **输入契约注入（`normalizeAgentConfig` + `sanitizeAgentHarness`）**：
   - 将知识库智能检索片段以 `[S1 · 《标题》 §章节]` 注入系统上下文。
   - 若 `harness.enabled === true`，将长期准则（`playbookRules`）、强制引用约束（`requireCitation`）、必含关键词（`mustIncludeKeywords`）与禁止输出词（`blockedKeywords`）合并注入 `finalSystemInstruction`。
2. **动态边界与防死循环（Loop Guardrails）**：
   - 由 Harness 配置动态控制 `MAX_ROUNDS`（1–8）、`MAX_TOTAL_TOOL_CALLS`（1–20）和单次超时预算 `TIMEOUT_MS`（15–120 秒）。
   - 记录已执行工具签名 `name + sortedArgs`；若开启 `blockDuplicateCalls` 且检测到重复调用，拦截执行并向模型回填 `blocked_by_harness` 提示，避免死循环空转。
   - 若开启 `toolRetryOnError`，内置工具或自定义 Webhook 返回错误时自动容错重试 **1 次**。
3. **事后校验门（Evaluator Gate）**：
   - 回复完成后执行确定性硬规则检查（必含词、屏蔽词、引用标注）。
   - 若开启 `verifyEnabled`，再调用轻量模型（`gemini-3.5-flash-lite`）对照 `verifyCriteria` 输出结构化通过状态与分数；结果统一写入实时 `trace` 步骤 `Harness 校验门 · 通过 / 需关注`。

> **存储说明**：为保持与现有 `firestore.rules` 严格白名单完全兼容、零断裂风险，各 Agent 的 Harness 策略持久化在浏览器 `localStorage`（`lingshu-agent-harness-${agentId}`），并通过 `CustomEvent` 在编辑器与调试台之间实时同步；每次发起 `/api/agent/stream` 请求时随请求体透传至服务端实时执行。

### 2. 智能分段检索（前后端共享）

`src/lib/kbRetrieval.ts` 是零 Node/DOM 依赖的纯 TypeScript 模块，同时被 `server.ts` 与 `KnowledgeView.tsx` 调用：

- **智能分段 (`chunkKnowledgeDocs`)**：按 Markdown 标题和段落切分，默认每段上限 `520` 字符、重叠 `60` 字符（可在工作区设置及知识库面板中实时调优）。
- **检索打分 (`retrieveRelevantChunks`)**：结合中文二元切词、英文/数字词元、精确短语、标题命中与章节命中权重排序，默认 `topK: 6`、`maxTotalChars: 5400`。
- **安全高亮 (`highlightSegments`)**：返回 `{ text, hit }[]` 片段数组，使用原生 JSX `<mark>` 渲染，避免拼接原始 HTML。

### 3. 自定义 Webhook 安全防护

`executeCustomWebhookTool` 在执行用户自定义 HTTP/Webhook 请求时施加以下保护：

- 仅允许 `http://` 与 `https://` 协议；校验目标主机名、IP 以及 DNS 解析结果，拦截回环、内网、链路本地、组播及保留地址。
- 拒绝自动重定向（`redirect: 'error'`），避免跳转绕过校验。
- 单次请求强制 `10` 秒超时（`AbortSignal.timeout(10000)`）。
- 屏蔽逐跳头和受控请求头（如 `host` 等），并移除请求头中的换行符。
- 响应体读取限制为 `16 KB` 上限，JSON 响应自动解析，超长内容截断处理。
