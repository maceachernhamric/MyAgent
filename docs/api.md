# 服务端 API 与 SSE 事件规范

所有后端接口均挂载在 `server.ts`（Express，JSON 请求体上限 `20mb`）。

## 接口总览

| 方法 | 路径 | 响应类型 | 用途 |
| --- | --- | --- | --- |
| `GET` | `/api/health` | JSON | 健康检查 |
| `POST` | `/api/tools/test` | JSON | 测试内置服务端函数工具 |
| `POST` | `/api/tools/webhook/test` | JSON | 在线联调自定义 HTTP/Webhook 工具 |
| `POST` | `/api/agent/run` | JSON | 单 Agent 非流式执行 |
| `POST` | `/api/agent/stream` | SSE | 单 Agent 实时流式执行（支持附件与 Harness 运行时护栏） |
| `POST` | `/api/workflow/run` | SSE | 多 Agent DAG 工作流执行（支持串行、并行波次、条件分支与单步重试） |
| `POST` | `/api/knowledge/parse` | JSON | PDF 文档提取为 Markdown |
| `POST` | `/api/knowledge/fetch-url` | JSON | 公开网页 URL 正文抓取 |
| `POST` | `/api/eval/judge` | JSON | 单条评测结果 AI 语义重新判分 |
| `POST` | `/api/eval/diagnose` | JSON | 基于评测失败用例进行 AI 根因诊断与提示词改写建议 |
| `POST` | `/api/eval/run` | SSE | 评测集批量回归执行与自动评分 |
| `POST` | `/api/audio/transcribe` | JSON | 语音录音转写为文字 |
| `POST` | `/api/audio/tts` | JSON | 文本转语音朗读（返回音频 Base64） |

> SSE 接口响应头统一为 `Content-Type: text/event-stream; charset=utf-8`，事件帧格式为：
> ```text
> event: <eventName>
> data: <jsonPayload>
> ```

---

## 1. 健康检查

`GET /api/health`

响应：
```json
{ "status": "ok" }
```

---

## 2. 内置工具测试

`POST /api/tools/test`

支持 `toolName`：`calculate_expression`、`get_current_datetime`、`analyze_text_stats`、`format_json_schema`。

请求示例：
```json
{
  "toolName": "calculate_expression",
  "args": { "expression": "(1280 * 1.13 + 350) / 12" }
}
```

响应：`{ "toolName", "output", "latencyMs" }`。

---

## 3. 自定义 Webhook 工具测试

`POST /api/tools/webhook/test`

请求体包含 `tool`（`name`、`slug`、`description`、`method`、`url`、`headers`、`parameters`）与 `args`。

安全限制：
- 仅允许公网 `http`/`https` 地址（校验证书主机名、IP 与 DNS 解析结果）。
- 禁止重定向、强制 `10s` 超时、响应体读取上限 `16 KB`。
- 过滤受控及逐跳请求头并剥离换行符。

---

## 4. 单 Agent 非流式 / 流式执行

- 非流式：`POST /api/agent/run`（返回完整结果 JSON）
- 流式：`POST /api/agent/stream`（返回 SSE 事件流）

公共请求体：
```json
{
  "model": "gemini-helium",
  "thinkingLevel": "medium",
  "systemInstruction": "你是一名严谨的助手...",
  "enabledTools": ["google_search", "calculate_expression"],
  "customTools": [],
  "knowledgeDocs": [
    { "id": "doc_1", "title": "产品规范", "content": "# 概述\n..." }
  ],
  "history": [
    { "role": "user", "content": "上一轮问题" },
    { "role": "assistant", "content": "上一轮回答" }
  ],
  "attachments": [],
  "harness": {
    "enabled": true,
    "maxToolRounds": 4,
    "maxToolCalls": 8,
    "blockDuplicateCalls": true,
    "timeoutSeconds": 60,
    "toolRetryOnError": true,
    "requireCitation": false,
    "mustIncludeKeywords": [],
    "blockedKeywords": [],
    "verifyEnabled": false,
    "verifyCriteria": "结论需有明确依据、条理清晰且无明显幻觉或前后矛盾。",
    "playbookRules": ""
  },
  "prompt": "当前提问（必填，≤15000 字符）"
}
```

> **Harness 运行时字段说明**：当 `harness.enabled` 为 `true` 时，服务端会校验并强制执行推理轮次上限（1–8）、工具调用上限（1–20）、超时熔断（15–120 秒）、重复调用签名拦截、失败自动重试 1 次、Playbook/引用/关键词系统契约注入以及事后校验门（Evaluator Gate），并将执行情况以 `trace` 事件推送至前端。

### `/api/agent/stream` SSE 事件

| 事件名 | Payload 示例 | 说明 |
| --- | --- | --- |
| `delta` | `{ "text": "片段..." }` | 增量文本 |
| `trace` | `{ "step": { "kind": "thought\|search\|url\|tool_call\|tool_result", "title": "...", "detail": "..." } }` | 推理摘要、搜索、工具调用、Harness 护栏与校验门轨迹 |
| `citation` | `{ "citation": { "url": "...", "title": "..." } }` | 网页来源引用 |
| `knowledge_citations` | `{ "items": [ { "snippetId": "S1", "docId": "...", "docTitle": "...", "heading": "...", "content": "...", "score": 8.2, "matchedTerms": ["..."] } ] }` | 本轮命中的知识库智能分段引用 |
| `done` | `{ "outputText", "model", "latencyMs", "citations", "knowledgeCitations", "traceSteps", "toolsUsed", "toolCallCount" }` | 执行完成汇总 |
| `error` | `{ "message": "错误信息" }` | 执行异常 |

---

## 5. 多 Agent DAG 工作流

`POST /api/workflow/run`（SSE）

请求体：
```json
{
  "input": "原始任务（必填，≤12000 字符）",
  "steps": [
    {
      "id": "step_1",
      "label": "资料收集",
      "agentName": "行业研究分析师",
      "instructionTemplate": "{{input}}",
      "model": "gemini-helium",
      "thinkingLevel": "medium",
      "systemInstruction": "...",
      "enabledTools": ["google_search"],
      "customTools": [],
      "knowledgeDocs": []
    }
  ],
  "edges": [
    {
      "id": "edge_1",
      "fromStepId": "step_1",
      "toStepId": "step_2",
      "conditionType": "always",
      "conditionValue": ""
    }
  ],
  "startStepIndex": 0,
  "initialPrevOutput": "",
  "initialOutputsByStepId": {}
}
```

说明：最多执行 **8** 个节点；支持 DAG 并行波次调度、条件分支（`always` / `contains` / `not_contains` / `ai_condition`）及失败节点缓存复用重试；每步模板支持 `{{input}}` 与 `{{prev}}` 占位符。

### SSE 事件

- `step.start` / `step.delta` / `step.trace` / `step.citation` / `step.complete`
- `step.skip`（条件分支未命中跳过） / `edge.status`（连线条件评估结果）
- `workflow.complete` / `workflow.error`

---

## 6. 知识库接口

- `POST /api/knowledge/parse`：接收 `{ fileName, mimeType: "application/pdf", dataBase64 }`（≤5 MB），提取为 Markdown（超 `20,000` 字符截断并置 `truncated: true`）。
- `POST /api/knowledge/fetch-url`：接收 `{ url }`（仅公网 `http`/`https`，≤2000 字符），返回 `{ title, content, truncated, sourceUrl }`。

---

## 7. 评测相关接口

- `POST /api/eval/run`（SSE）：批量执行最多 **25** 条测试用例（支持 `judgeMode`: `hybrid` / `ai` / `keyword`），推送 `case.start`、`case.done`、`eval.complete`、`eval.error`。
- `POST /api/eval/judge`：对单条用例输出执行 AI 语义裁判评分，返回 `{ passed, score, reason }`。
- `POST /api/eval/diagnose`：汇总失败用例并调用模型生成问题根因分析与提示词优化建议。

---

## 8. 音频接口

- `POST /api/audio/transcribe`：接收录音音频 Base64 与 `mimeType`，返回识别文字。
- `POST /api/audio/tts`：接收待朗读文本，返回合成音频 Base64 与 `mimeType`。
