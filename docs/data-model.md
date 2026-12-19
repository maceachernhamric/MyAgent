# 数据模型与安全规则

数据库定义以根目录 `firebase-blueprint.json` 为单一事实来源，安全规则位于 `firestore.rules`，前端访问统一封装在 `src/lib/firestoreService.ts`。

## Firestore 集合清单（12 项）

| 路径 | 实体 | 说明 | 可变性 / 权限 |
| --- | --- | --- | --- |
| `/users/{userId}` | `UserProfile` | 登录用户基础信息与模板导入标记 | 仅本人读写（`uid == request.auth.uid`） |
| `/agents/{agentId}` | `Agent` | Agent 定义（模型、指令、内置工具、可选 `customToolIds`、知识库 ID） | 仅 `ownerId` 本人 CRUD |
| `/agents/{agentId}/versions/{versionId}` | `AgentVersion` | Agent 提示词与配置版本快照（可选 `customToolIds`） | 不可变追加写，仅 `ownerId` 本人读/删 |
| `/workflows/{workflowId}` | `Workflow` | 多 Agent 串行协作工作流配置 | 仅 `ownerId` 本人 CRUD |
| `/workflowRuns/{wfRunId}` | `WorkflowRun` | 工作流执行历史与逐步输出/耗时（用于回放） | 不可变追加写，仅 `ownerId` 本人读/删 |
| `/knowledge/{docId}` | `KnowledgeDoc` | 知识库参考文档（Markdown） | 仅 `ownerId` 本人 CRUD |
| `/conversations/{conversationId}` | `Conversation` | 调试对话会话元数据 | 仅 `ownerId` 本人 CRUD |
| `/conversations/{conversationId}/messages/{messageId}` | `Message` | 会话消息明细（含可选 `knowledgeCitations`） | 仅 `ownerId` 本人读/增/删 |
| `/runs/{runId}` | `RunLog` | Agent 与工作流运行日志 | 仅 `ownerId` 本人读/增/删 |
| `/evalSuites/{suiteId}` | `EvalSuite` | 评测集与测试用例列表 | 仅 `ownerId` 本人 CRUD |
| `/evalRuns/{evalRunId}` | `EvalRun` | 批量回归评测结果快照 | 不可变追加写，仅 `ownerId` 本人读/删 |
| `/customTools/{toolId}` | `CustomTool` | 自定义 HTTP/Webhook 工具定义与参数 Schema | 仅 `ownerId` 本人 CRUD |

> 向后兼容性：`Agent` / `AgentVersion` 上的 `customToolIds` 以及 `Message` 上的 `knowledgeCitations` 均为**可选字段**，确保历史已落库文档在读取和校验时不发生断裂。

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

## 查询与配额设计

- 所有集合列表查询均按 `where('ownerId', '==', uid)` 配合有界 `limit(...)` 读取，避免全表扫描。
- 新增集合（如 `customTools`、`workflowRuns`）在客户端完成时间排序，避免强依赖额外的 Firestore 复合索引。
- 使用一次性 `getDocs` 读取而非高频实时监听，控制读取单元消耗。

## 安全规则要点与复核提示

- 鉴权模式：仅配置 Google 登录（`signInWithPopup`）。
- 数据隔离：所有用户数据严格绑定 `request.auth.uid == ownerId`（`/users/{userId}` 绑定 `userId`），未登录或跨账号请求一律拒绝。
- 字段白名单：更新操作通过 `affectedKeys().hasOnly([...])` 限定允许修改的字段，防止越权篡改 `ownerId` 或 `createdAt`。
- 静态检查：每次修改 `firestore.rules` 后须执行：
  ```bash
  npx eslint firestore.rules
  ```
- **复核提示**：在将应用面向外部或多人团队广泛分享前，建议结合实际权限模型进一步复核并测试 `firestore.rules`（亦可参考根目录 `security_spec.md`）。
