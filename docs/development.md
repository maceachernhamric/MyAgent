# 开发、配置与部署指南

## 环境要求

- Node.js（推荐 20+，支持 ES Module 与 `--import` / `tsx`）
- npm 或 bun（仓库内包含 `bun.lock` 与 `package.json`）
- 可访问的 Gemini API Key
- 已配置 Google 登录与 Firestore 命名数据库的 Firebase 项目（配置见 `firebase-applet-config.json`）

## 环境变量

参照根目录 `.env.example` 配置以下变量（请勿将真实密钥提交至代码仓库）：

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `GEMINI_API_KEY` | 是 | 服务端调用 `@google/genai` Interactions API 所需的密钥；严禁暴露到前端代码中 |
| `APP_URL` | 否 | 应用托管访问地址，用于自引用链接与 API 端点说明 |

> 端口约定：服务监听端口固定为 `3000`（AI Studio 运行环境要求），前端通过相对路径 `/api/*` 与服务端通信。

## 常用脚本（`package.json`）

| 命令 | 实际执行 | 说明 |
| --- | --- | --- |
| `npm run dev` | `tsx server.ts` | 启动开发态全栈服务（Express + Vite 中间件） |
| `npm run build` | `vite build` | 编译前端 SPA 到 `dist/` |
| `npm start` | `node server.ts` | 生产模式启动服务 |
| `npm run preview` | `vite preview` | 仅预览前端静态构建产物 |
| `npm run lint` | `tsc --noEmit` | 全项目 TypeScript 类型检查 |
| `npm run clean` | `rm -rf dist server.js` | 清理构建产物 |
| `npx eslint firestore.rules` | ESLint | 检查 Firestore 安全规则语法与常见风险 |

## 部署流程检查清单

1. 确认 `GEMINI_API_KEY` 已在运行环境的 Secrets / 环境变量中配置。
2. 如修改过 `firestore.rules`，先运行 `npx eslint firestore.rules` 确保零报错，再部署规则到对应 Firebase 项目。
3. 执行类型检查与前端构建：
   ```bash
   npm run lint && npm run build
   ```
4. 使用 `npm start` 启动服务，并通过 `GET /api/health` 验证 `{ "status": "ok" }`。

## 常见问题排查

### 1. 登录后读取或保存云端数据报权限错误
- 检查 `firebase-applet-config.json` 中的 `firestoreDatabaseId` 是否与目标 Firestore 数据库一致（项目使用命名数据库而非 `(default)`）。
- 检查当前最新 `firestore.rules` 是否已部署生效。

### 2. PDF 解析或网页 URL 抓取失败
- PDF 需为未加密的 `application/pdf` 且体积不超过 **5 MB**。
- 网页抓取仅支持可公开访问且无需登录的 `http://` / `https://` 地址，内网、回环或保留 IP 地址会被拦截。

### 3. 自定义 Webhook 测试报错或超时
- 确认目标 URL 为可从服务端访问的公网 `http://` 或 `https://` 地址。
- 确认目标接口不依赖 `3xx` 重定向（服务出于安全考虑禁止自动重定向），并在 **10 秒**内返回响应。
- 响应体超过 `16 KB` 会被自动截断。

### 4. Agent Harness 核验环或工具调用被拦截
- 若右侧执行轨迹显示 `Harness 防死循环拦截`，说明模型连续发出了完全相同的工具名称与参数；可调整系统指令或在「Harness 护栏」中检查轮次/调用上限配置。
- 若开启了「AI 核验闭环」但底层模型配额受限，系统会自动退化为执行本地硬规则校验（引用/必含词/屏蔽词），不会中断主对话结果返回。

### 5. 工作流 / 评测中知识库未按预期命中
- 可前往 **「知识库」→「检索调试沙盒」** 输入相同提问，并切换 **「切片预览」** 调节切片大小、重叠字符与 Top-K。
- 使用清晰的 Markdown 标题（`#` / `##`）组织知识文档，可显著提升章节级召回精准度。

### 6. 迁移工作区配置或清理浏览器缓存前备份
- 点击顶栏齿轮打开 **「工作区设置与备份」**，一键导出全量 JSON 备份文件，可在新环境或清理缓存后安全追加恢复。
