# 灵枢 Agent 项目文档

> 面向研发与产品团队的可配置 AI Agent 构建、工具编排、知识库挂载、回归评测与执行追踪平台。

## 平台简介

**灵枢 Agent**（`metadata.json` 名称：`灵枢 Agent`）是一个全栈 Web 应用，前端采用 **React 19 + Vite 8 + Tailwind CSS v4**，后端采用 **Express (`server.ts`) + `@google/genai` Interactions API**，用户鉴权与持久化存储基于 **Firebase Google 登录 + Cloud Firestore**。

核心目标是将提示词配置、工具调用、私有知识库、多 Agent 协作流和自动化回归评测整合进同一个工作台，并完整留存执行轨迹、引用片段与耗时历史。

## 核心能力一览

| 模块 | 核心功能 |
| --- | --- |
| **我的 Agent** | 创建/编辑/复制/删除 Agent；内置 3 套模板一键导入；提示词版本快照、逐行 Diff 对比与一键回滚 |
| **协作工作流** | 最多 8 步串行多 Agent 编排（支持 `{{input}}`、`{{prev}}` 模板变量）；自动保存执行历史、耗时分布条与逐步播放回放 |
| **对话调试** | 多轮 SSE 实时流式输出；动态推理与工具轨迹侧栏；支持停止生成、编辑重发、重新生成；知识库引用片段与高亮展示 |
| **评测集** | 最多 25 条回归测试用例；关键词确定性校验 + 模型 Rubric JSON 自动判分；支持两次运行（A vs B）逐条对比与回归高亮 |
| **知识库** | 手动录入 Markdown；本地文档上传解析（`.pdf`、`.md`、`.txt`、`.json`、`.csv`）；网页 URL 正文抓取；实时「分段检索测试」预览 |
| **工具中心** | 6 项内置能力与服务端函数在线测试；支持自定义 HTTP/Webhook 工具（`GET`/`POST`/`PUT`、自定义请求头、参数 Schema 与在线联调） |
| **运行记录** | 汇总 Agent 与工作流真实调用日志；耗时与成功率趋势可视化（Recharts）；支持按需清理记录 |
| **全局体验** | 浅色 / 深色模式切换（本地持久化）；响应式侧栏与抽屉交互 |

## 文档目录

| 文档 | 内容说明 |
| --- | --- |
| [系统架构与技术栈](./architecture.md) | 前后端架构、目录结构、工具调用循环与智能分段检索原理 |
| [功能模块使用手册](./features.md) | 各工作台模块的操作流程、限制边界与最佳实践 |
| [服务端 API 与 SSE 规范](./api.md) | 全部 REST 与 SSE 接口的参数、返回结构、事件流与错误说明 |
| [数据模型与安全规则](./data-model.md) | Firestore 12 个集合/子集合 Schema、字段上限、访问控制与复核建议 |
| [开发、配置与部署指南](./development.md) | 环境变量、常用脚本、规则校验、构建启动与故障排查 |

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 配置环境变量（参考 .env.example）
#    至少配置 GEMINI_API_KEY 与 APP_URL

# 3. 启动开发服务（Express + Vite 中间件，默认端口 3000）
npm run dev
```

常用校验与构建命令：

```bash
npm run lint                      # TypeScript 类型检查（tsc --noEmit）
npx eslint firestore.rules        # Firestore 安全规则静态检查
npm run build                     # 构建前端静态资源至 dist/
npm start                         # 生产环境启动（node server.ts）
```
