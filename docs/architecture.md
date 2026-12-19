# 系统架构与技术栈

## 技术栈总览

| 层级 | 主要技术 | 版本 / 说明 |
| --- | --- | --- |
| 前端框架 | React, TypeScript | React `^19.0.1`, TypeScript `^7.0.2` |
| 构建工具 | Vite, `@vitejs/plugin-react` | Vite `^8.3.0` |
| 样式方案 | Tailwind CSS v4, `@tailwindcss/vite` | CSS 变量与 `dark` 类切换浅/深色主题 |
| 图标与渲染 | `lucide-react`, `react-markdown`, `remark-gfm`, `recharts` | Markdown/GFM 表格渲染、趋势图表 |
| 后端服务 | Express, `tsx`, `dotenv` | 单入口 `server.ts`，开发态挂载 `vite.middlewares`，生产态托管 `dist/` |
| AI SDK | `@google/genai` | Interactions API (`ai.interactions.create`) |
| 身份与数据库 | Firebase Auth (Google), Cloud Firestore | 命名数据库（由 `firebase-applet-config.json` 指定 `firestoreDatabaseId`） |
| 规则校验 | ESLint, `@firebase/eslint-plugin-security-rules` | 校验 `firestore.rules` |

## 总体架构

```text
+-----------------------------------------------------------------------+
|                         浏览器（React 19 SPA）                         |
|  Auth Gate (Google Popup)  ·  Light/Dark Theme  ·  7 大工作台视图       |
|  - AgentsView / AgentEditorDrawer（配置、版本快照、逐行 Diff）          |
|  - WorkflowsView（编排、SSE 实时执行、历史与逐步回放）                   |
|  - PlaygroundView（流式对话、轨迹面板、引用高亮）                        |
|  - EvalsView（批量回归、运行 A vs B 对比高亮）                          |
|  - KnowledgeView（上传、URL 抓取、分段检索测试）                         |
|  - ToolsView（内置工具 + 自定义 Webhook 管理与联调）                     |
|  - RunsView（执行明细与趋势图表）                                        |
+-------------------+-----------------------------------+---------------+
                    |                                   |
        Firebase Web SDK                        HTTP / SSE (/api/*)
    （直接读写，受 firestore.rules 保护）      （密钥仅保存在服务端环境变量）
                    |                                   |
                    v                                   v
+-----------------------------------+   +-------------------------------+
|        Firebase Cloud             |   |      Express server.ts        |
|  - Google Authentication          |   |  - Agent 工具调用循环 (≤4 轮)  |
|  - Firestore Enterprise           |   |  - 智能分段检索 (kbRetrieval)  |
|    12 个集合 / 子集合              |   |  - 服务端内置函数执行器        |
+-----------------------------------+   |  - 自定义 Webhook 安全代理     |
                                        |  - PDF 解析 / URL 正文抓取     |
                                        |  - 批量回归评测与模型判分       |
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
├── server.ts                    # Express 后端入口：API、SSE、工具循环、Webhook 执行器、Vite/静态托管
├── firebase-blueprint.json      # Firestore 实体 Schema 与路径定义（单一事实来源）
├── firestore.rules              # Firestore 安全规则（严格按 ownerId / userId 隔离）
├── firebase-applet-config.json  # Firebase 客户端配置与命名数据库 ID
├── metadata.json                # 应用名称、描述与服务端 Gemini 能力声明
├── .env.example                 # 环境变量模板
├── package.json                 # 依赖与脚本
├── eslint.config.mjs            # ESLint 配置（含 Firestore 安全规则插件）
├── docs/                        # 项目文档
└── src/
    ├── main.tsx                 # React 入口
    ├── App.tsx                  # 鉴权门禁、全局状态、CRUD、SSE 流调度、导航外壳
    ├── index.css                # Tailwind v4 导入与 Markdown 样式
    ├── types/
    │   └── agent.ts             # 全站共享 TypeScript 类型定义
    ├── lib/
    │   ├── firebase.ts          # Firebase App / Auth / Firestore 初始化
    │   ├── firestoreService.ts  # Firestore 全部集合的 CRUD 与查询封装
    │   ├── kbRetrieval.ts       # 前后端共享纯 TS 分段切片、相关性打分与安全高亮模块
    │   ├── sse.ts               # 基于 fetch 的 POST SSE 流解析器（支持 AbortSignal）
    │   ├── textDiff.ts          # 提示词版本逐行 Diff 计算
    │   └── toolsCatalog.ts      # 内置工具目录、模型选项、预设模板与字段长度常量 LIMITS
    ├── components/
    │   ├── LandingView.tsx      # 未登录着陆页与 Google 登录入口
    │   ├── AgentsView.tsx       # Agent 列表与模板导入
    │   ├── AgentEditorDrawer.tsx# Agent 侧滑编辑器、版本历史、逐行 Diff 与回滚
    │   ├── AgentAvatar.tsx      # Agent 头像渲染
    │   ├── WorkflowsView.tsx    # 工作流编排、SSE 执行、历史列表与耗时回放播放器
    │   ├── PlaygroundView.tsx   # 多轮流式调试台、轨迹侧栏、知识库引用片段高亮
    │   ├── EvalsView.tsx        # 评测集管理、批量回归执行、A/B 对比与回归高亮
    │   ├── KnowledgeView.tsx    # 知识库 CRUD、拖拽上传、URL 抓取与分段检索测试
    │   ├── ToolsView.tsx        # 内置工具与自定义 HTTP/Webhook 工具管理与联调
    │   ├── RunsView.tsx         # 运行记录表格与 Recharts 趋势图
    │   └── ErrorBoundary.tsx    # 全局错误边界
    └── assets/images/           # Hero 图与预置 Agent 头像资源
```

## 核心执行流程

### 1. 智能分段检索（前后端共享）

`src/lib/kbRetrieval.ts` 是零 Node/DOM 依赖的纯 TypeScript 模块，同时被 `server.ts`（实际注入上下文）和 `KnowledgeView.tsx`（实时检索测试预览）调用，确保预览结果与实际召回高度一致：

- **智能分段 (`chunkKnowledgeDocs`)**：按 Markdown 标题（`#`~`######`）和段落切分，默认每段上限约 `520` 字符，长段重叠约 `60` 字符，保留所属章节标题 `heading`。
- **检索打分 (`retrieveRelevantChunks`)**：提取中文二元切词（过滤常见停用词）与英文/数字词元，结合精确短语、标题命中与章节命中权重排序。
- **预算控制**：默认 `topK: 6`、`maxTotalChars: 5400`、`maxChunkChars: 520`；查询非常宽泛且无命中时回退至前导片段。
- **注入与引用标注**：以 `[S1 · 《文档标题》 §章节]` 格式注入系统上下文，并通过 SSE 事件 `knowledge_citations` 将引用片段推送至前端，供回复下方与轨迹面板展开查看。
- **安全高亮 (`highlightSegments`)**：将文本拆分为 `{ text, hit }[]` 片段数组，前端使用原生 JSX `<mark>` 渲染，避免拼接原始 HTML。

### 2. 单 Agent 工具调用循环 (`executeAgentLoop`)

1. 规范化请求参数（模型、思考强度、系统指令、内置工具、自定义 Webhook 工具、历史对话、知识库检索片段）。
2. 构建工具声明：包括 Google 原生工具（`google_search`、`url_context`）、服务端函数工具（`FUNCTION_DECLARATIONS`）和用户自定义 Webhook 函数声明。
3. 最多执行 **4 轮**（`MAX_ROUNDS = 4`）模型交互循环：
   - 实时流式推送文本增量（`delta`）、推理/调用轨迹（`trace`）与网页引用（`citation`）。
   - 若模型发出 `function_call`，服务端并发执行内置函数或自定义 Webhook 工具（`Promise.all`），将结果回填继续下一轮推理，直到模型输出最终文本。

### 3. 自定义 Webhook 安全防护

`executeCustomWebhookTool` 在执行用户自定义 HTTP/Webhook 请求时施加以下保护：

- 仅允许 `http://` 与 `https://` 协议；校验目标主机名、IP 以及 DNS 解析结果，拦截回环、内网、链路本地、组播及保留地址。
- 拒绝自动重定向（`redirect: 'error'`），避免跳转绕过校验。
- 单次请求强制 `10` 秒超时（`AbortSignal.timeout(10000)`）。
- 屏蔽逐跳头和受控请求头（如 `host` 等），并移除请求头中的换行符。
- 响应体读取限制为 `16 KB` 上限，JSON 响应自动解析，超长内容截断处理。
