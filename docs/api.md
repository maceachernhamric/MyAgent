# 服务端 API 与 SSE 事件规范

所有后端接口均挂载在 `server.ts`（Express，JSON 请求体上限 `10mb`）。

## 接口总览

| 方法 | 路径 | 响应类型 | 用途 |
| --- | --- | --- | --- |
| `GET` | `/api/health` | JSON | 健康检查 |
| `POST` | `/api/tools/test` | JSON | 测试内置服务端函数工具 |
| `POST` | `/api/tools/webhook/test` | JSON | 在线联调自定义 HTTP/Webhook 工具 |
| `POST` | `/api/agent/run` | JSON | 单 Agent 非流式执行 |
| `POST` | `/api/agent/stream` | SSE | 单 Agent 实时流式执行 |
| `POST` | `/api/workflow/run` | SSE | 多 Agent 串行工作流执行 |
| `POST` | `/api/knowledge/parse` | JSON | PDF 文档提取为 Markdown |
| `POST` | `/api/knowledge/fetch-url` | JSON | 公开网页 URL 正文抓取 |
| `POST` | `/api/eval/run` | SSE | 评测集批量回归执行与自动评分 |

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

请求体：
```json
{
  "toolName": "calculate_expression",
  "args": { "expression": "(1280 * 1.13 + 350) / 12" }
}
```

支持的 `toolName`：`calculate_expression`、`get_current_datetime`、`analyze_text_stats`、`format_json_schema`。

响应：
```json
{
  "toolName": "calculate_expression",
  "output": { "...": "工具返回结果" },
  "latencyMs": 1
}
```

错误：`400` 不支持的测试工具。

---

## 3. 自定义 Webhook 工具测试

`POST /api/tools/webhook/test`

请求体：
```json
{
  "tool": {
    "id": "optional-id",
    "name": "查询订单状态",
    "slug": "query_order_status",
    "description": "根据订单号查询物流状态",
    "method": "POST",
    "url": "https://api.example.com/orders/status",
    "headers": [{ "key": "X-Client", "value": "lingshu" }],
    "parameters": [
      { "name": "orderId", "type": "string", "description": "订单编号", "required": true }
    ]
  },
  "args": { "orderId": "ORD-1001" }
}
```

安全限制：
- 仅允许公网 `http`/`https` 地址（校验证书主机名、IP 与 DNS 解析结果）。
- 禁止重定向、强制 `10s` 超时、响应体读取上限 `16 KB`。
- 过滤受控及逐跳请求头并剥离换行符。

响应：
```json
{
  "toolName": "查询订单状态",
  "output": { "...": "HTTP 状态与解析后的响应内容" },
  "latencyMs": 238
}
```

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
  "prompt": "当前提问（必填，≤15000 字符）"
}
```

### `/api/agent/stream` SSE 事件

| 事件名 | Payload 示例 | 说明 |
| --- | --- | --- |
| `delta` | `{ "text": "片段..." }` | 增量文本 |
| `trace` | `{ "step": { "kind": "tool_call", "title": "...", "detail": "..." } }` | 推理摘要、搜索、工具调用或返回轨迹 |
| `citation` | `{ "citation": { "url": "...", "title": "..." } }` | 网页来源引用 |
| `knowledge_citations` | `{ "items": [ { "snippetId": "S1", "docId": "...", "docTitle": "...", "heading": "...", "content": "...", "score": 8.2, "matchedTerms": ["..."] } ] }` | 本轮命中的知识库智能分段引用 |
| `done` | `{ "outputText", "model", "latencyMs", "citations", "knowledgeCitations", "traceSteps", "toolsUsed", "toolCallCount" }` | 执行完成汇总 |
| `error` | `{ "message": "错误信息" }` | 执行异常 |

---

## 5. 多 Agent 串行工作流

`POST /api/workflow/run`（SSE）

请求体：
```json
{
  "input": "原始任务（必填，≤12000 字符）",
  "steps": [
    {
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
  ]
}
```

说明：最多执行 **8** 个步骤；每步模板支持 `{{input}}` 与 `{{prev}}` 占位符。

### SSE 事件

| 事件名 | Payload 说明 |
| --- | --- |
| `step.start` | `{ stepIndex, label, agentName, promptPreview }` |
| `step.delta` | `{ stepIndex, text }` |
| `step.trace` | `{ stepIndex, step }` |
| `step.citation` | `{ stepIndex, citation }` |
| `step.complete` | `{ stepIndex, label, agentName, outputText, latencyMs, toolCallCount, citations, traceSteps }` |
| `workflow.complete` | `{ finalOutput, totalLatencyMs, toolsUsed, totalToolCalls, totalCitations }` |
| `workflow.error` | `{ message }` |

---

## 6. 知识库 PDF 解析

`POST /api/knowledge/parse`

请求体：
```json
{
  "fileName": "spec.pdf",
  "mimeType": "application/pdf",
  "dataBase64": "<Base64 编码的 PDF，长度 ≤7,500,000（约 5 MB）>"
}
```

响应：
```json
{
  "content": "# 文档标题\n...",
  "truncated": false,
  "originalLength": 3420
}
```

说明：仅接受 `mimeType === "application/pdf"`；提取超过 `20,000` 字符时截断并置 `truncated: true`。

---

## 7. 知识库网页 URL 抓取

`POST /api/knowledge/fetch-url`

请求体：
```json
{ "url": "https://example.com/article" }
```

响应：
```json
{
  "title": "提取的网页标题",
  "content": "> 来源链接：https://example.com/article\n\n# ...",
  "truncated": false,
  "sourceUrl": "https://example.com/article"
}
```

说明：仅接受公网 `http`/`https` URL（≤2000 字符）；超过 `20,000` 字符自动截断。

---

## 8. 批量回归评测

`POST /api/eval/run`（SSE）

请求体：
```json
{
  "agent": {
    "model": "gemini-helium",
    "thinkingLevel": "medium",
    "systemInstruction": "...",
    "enabledTools": ["calculate_expression"],
    "customTools": [],
    "knowledgeDocs": []
  },
  "cases": [
    {
      "id": "case_1",
      "prompt": "请计算 (1280 * 1.13 + 350) / 12",
      "expectedKeywords": ["149.7"],
      "judgeCriteria": "结果需准确"
    }
  ]
}
```

说明：单次最多 **25** 条用例；若用例包含 `judgeCriteria`，除关键词校验外还会调用 `gemini-helium` 以结构化 JSON（`pass` / `score` / `reason`）判分，最终 `passed = keywordPass && judgePass`。

### SSE 事件

| 事件名 | Payload 说明 |
| --- | --- |
| `case.start` | `{ index, caseId, prompt }` |
| `case.done` | `{ index, result }`（含 `actualOutput`、`matchedKeywords`、`missingKeywords`、`passed`、`score`、`reason`、`latencyMs`、`errorMessage`） |
| `eval.complete` | `{ totalCases, passedCases, passRate, avgLatencyMs, results }` |
| `eval.error` | `{ message }` |
