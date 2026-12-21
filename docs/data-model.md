# 数据模型与安全规则

数据库定义以根目录 `firebase-blueprint.json` 为单一事实来源，安全规则位于 `firestore.rules`，前端访问统一封装在 `src/lib/firestoreService.ts`。

## Firestore 集合清单（12 项）

| 路径 | 实体 | 说明 | 可变性 / 权限 |
| --- | --- | --- | --- |
| `/users/{userId}` | `UserProfile` | 登录用户基础信息与模板导入标记 | 仅本人读写（`uid == request.auth.uid`） |
| `/agents/{agentId}` | `Agent` | Agent 定义（模型、指令、内置工具、可选 `customToolIds`、知识库 ID、`pinned`） | 仅 `ownerId` 本人 CRUD |
| `/agents/{agentId}/versions/{versionId}` | `AgentVersion` | Agent 提示词与配置版本快照（可选 `customToolIds`） | 不可变追加写，仅 `ownerId` 本人读/删 |
| `/workflows/{workflowId}` | `Workflow` | 多 Agent DAG 协作工作流配置（含可选 `edges`、`pinned` 与节点坐标） | 仅 `ownerId` 本人 CRUD |
| `/workflowRuns/{wfRunId}` | `WorkflowRun` | 工作流执行历史与逐步输出/耗时（用于回放与 A/B Diff） | 不可变追加写，仅 `ownerId` 本人读/删 |
| `/knowledge/{docId}` | `KnowledgeDoc` | 知识库参考文档（Markdown） | 仅 `ownerId` 本人 CRUD |
| `/conversations/{conversationId}` | `Conversation` | 调试对话会话元数据 | 仅 `ownerId` 本人 CRUD |
| `/conversations/{conversationId}/messages/{messageId}` | `Message` | 会话消息明细（含可选 `knowledgeCitations`、`attachments`） | 仅 `ownerId` 本人读/增/删 |
| `/runs/{runId}` | `RunLog` | Agent 与工作流运行日志 | 仅 `ownerId` 本人读/增/删 |
| `/evalSuites/{suiteId}` | `EvalSuite` | 评测集与测试用例列表 | 仅 `ownerId` 本人 CRUD |
| `/evalRuns/{evalRunId}` | `EvalRun` | 批量回归评测结果快照 | 不可变追加写，仅 `ownerId` 本人读/删 |
| `/customTools/{toolId}` | `CustomTool` | 自定义 HTTP/Webhook 工具定义与参数 Schema | 仅 `ownerId` 本人 CRUD |

> 向后兼容性：`customToolIds`、`edges`、`pinned`、`knowledgeCitations` 与 `attachments` 均为**可选字段**，确保历史已落库文档在读取和校验时不发生断裂。

## 浏览器本地配置与偏好（`localStorage`）

以下 UI 偏好与扩展策略保存在客户端 `localStorage` 中，**不改变 `firestore.rules` 严格白名单校验**：

| 存储键 | 对应模块 | 用途 |
| --- | --- | --- |
| `lingshu-theme` | 全局主题 | 浅色 / 深色模式（`light` / `dark`） |
| `lingshu-sidebar-collapsed` | 全局布局 | 桌面端侧边栏折叠状态（`1` / `0`） |
| `lingshu-workspace-settings-v1` | 统一设置 | 默认模型、思考强度、知识库切分/重叠/Top-K、每日/每月预算阈值 |
| `lingshu-token-pricing-v1` | 费用看板 | 自定义模型输入/输出单价表 |
| `lingshu-cost-currency` | 费用看板 | 显示币种（`USD` / `CNY`） |
| `lingshu-agent-harness-${agentId}` | Agent Harness | 各 Agent 独立的 Harness 运行时护栏配置（轮次、防死循环、引用、核验环、Playbook） |
| `lingshu-ctx-summary-${convId}` | 对话调试台 | 各会话独立的上下文压缩摘要与保留轮次 |
| `lingshu-prompt-templates-v1` | 变量模板库 | 用户自定义 `{{var:default}}` 提示词模板 |
| `lingshu-eval-judge-mode` | 评测集 | 默认判分模式（`hybrid` / `ai` / `keyword`） |
| `lingshu-agents-density` / `lingshu-runs-density` | 列表密度 | 舒适 / 紧凑密度视图偏好 |
| `lingshu-canvas-grid` | 工作流画布 | 网格模式（`dots` / `lines` / `none`） |
| `lingshu-canvas-compact` | 工作流画布 | 精简节点卡片开关（`1` / `0`） |
| `lingshu-canvas-minimap` | 工作流画布 | 导航小地图显示开关（`1` / `0`） |

## 关键字段长度与数量上限（`LIMITS`）

与 `src/lib/toolsCatalog.ts` 及 `firebase-blueprint.json` 保持同步：

| 常量 | 上限 | 对应字段 |
| --- | --- | --- |
| `AGENT_NAME` / `WORKFLOW_NAME` / `EVAL_NAME` | `80` | 名称 |
| `AGENT_DESC` / `WORKFLOW_DESC` / `EVAL_DESC` | `300` | 描述 |
| `SYSTEM_INSTRUCTION` | `8000` | 系统指令 |
| `VERSION_NOTE` | `200` | 版本快照备注 |
| `KB_TITLE` | `120` | 知识文档标题 |
| `KB_CATEGORY` | `40` | 知识文档分类 |
| `KB_CONTENT` | `20000` | 知识文档正文 |
| `CONVERSATION_TITLE` | `120` | 会话标题 |
| `MESSAGE_CONTENT` | `30000` | 单条消息内容 |
| `PROMPT_PREVIEW` | `300` | 运行日志输入摘要 |
| `OUTPUT_PREVIEW` / `ERROR_PREVIEW` | `500` | 运行日志输出/错误摘要 |
| `CUSTOM_TOOL_NAME` | `60` | 自定义工具显示名称 |
| `CUSTOM_TOOL_SLUG` | `48` | 自定义工具标识（`^[a-z][a-z0-9_]*$`） |
| `CUSTOM_TOOL_DESC` | `300` | 自定义工具说明 |
| `CUSTOM_TOOL_URL` | `500` | 自定义工具 URL（`http://` 或 `https://`） |
| `knowledgeCitations`（单条消息） | `12` 段 | 智能检索引用片段数 |

## 安全规则要点

- 鉴权模式：仅配置 Google 登录（`signInWithPopup`）。
- 数据隔离：所有用户数据严格绑定 `request.auth.uid == ownerId`（`/users/{userId}` 绑定 `userId`），未登录或跨账号请求一律拒绝。
- 字段白名单：更新操作通过 `affectedKeys().hasOnly([...])` 限定允许修改的字段，防止越权篡改 `ownerId` 或 `createdAt`。
- 静态检查：每次修改 `firestore.rules` 后须执行 `npx eslint firestore.rules`。
