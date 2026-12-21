# 灵枢 Agent 项目文档

> 面向研发与产品团队的可配置 AI Agent 构建、Harness 护栏治理、多 Agent DAG 编排、知识库挂载、回归评测与执行追踪平台。

## 平台简介

**灵枢 Agent**（`metadata.json` 名称：`灵枢 Agent`）是一个全栈 Web 应用，前端采用 **React 19 + Vite 8 + Tailwind CSS v4**，后端采用 **Express (`server.ts`) + `@google/genai` Interactions API**，用户鉴权与持久化存储基于 **Firebase Google 登录 + Cloud Firestore**。

平台围绕 **「Agent = Model + Harness」** 的工程方法论，将提示词配置、运行时护栏（轮次/预算/防死循环/引用约束/核验闭环）、工具调用、私有知识库、可视化多 Agent DAG 工作流、多模式评测与 Token 成本看板整合在同一个工作台中。

## 核心能力一览

| 模块 | 核心功能 |
| --- | --- |
| **我的 Agent** | 创建/编辑/复制/删除/置顶 Agent；3 套模板一键导入；提示词版本快照、逐行 Diff 与一键回滚；**Agent Harness 护栏标签页**（4 套预设、轮次/调用上限、超时熔断、重复调用防死循环拦截、工具失败重试、强制引用、必含/屏蔽词、AI 核验闭环、类 `AGENTS.md` Playbook 记忆）；列表紧凑/舒适密度切换 |
| **协作工作流** | 可视化 DAG 画布（最多 8 个节点，支持并行扇出、条件分支连线、撤销/重做、自动布局、磁吸对齐、`Delete` / `Ctrl+D` / `Ctrl+S` 快捷键、全屏沉浸模式、精简/详细节点卡片、**交互式小地图导航**、PNG/SVG/JSON 导出）；**多任务批量执行与 CSV 汇总导出**；历史运行 **A/B 并排 Diff 对比**与逐步播放回放 |
| **对话调试** | 多轮 SSE 实时流式输出；**Harness 实时状态徽章与轨迹审计**；**斜杠快捷指令菜单**（`/tpl`、`/json`、`/compress`、`/arena`、`/export`、`/harness`、`/new`、`/clear`）；**Arena 双 Agent/双模型并排对比**；强制结构化 **JSON 输出模式**与 Schema 校验；**上下文压缩摘要记忆**；变量模板表单填充；图片/PDF/文本附件、语音转写输入与 TTS 朗读；导出 Markdown |
| **评测集** | 最多 25 条回归用例；关键词确定性校验 + AI Rubric 语义判分；失败用例一键 **AI 诊断并生成提示词改写建议**；两次运行（A vs B）逐条对比与回归高亮；**一键导出 Markdown 归档报告**；配置 JSON 导入/导出 |
| **知识库** | 手动录入 Markdown；本地文件拖拽解析（`.pdf`/`.md`/`.txt`/`.json`/`.csv`）；网页 URL 正文抓取；多分类标签筛选与「已引用 / 未绑定」状态提醒；**切片可视化预览与参数调优**（切片大小/重叠/Top-K）；实时检索调试沙盒；**基于文档一键生成测试问答并写入评测集** |
| **工具中心** | 6 项内置能力与服务端函数在线测试；自定义 HTTP/Webhook 工具（`GET`/`POST`/`PUT`、自定义请求头、参数 Schema、在线联调、**粘贴 cURL 一键导入**）；**关键词搜索与全部/自定义/内置类型筛选** |
| **运行记录** | 汇总 Agent 与工作流真实调用日志；**Token 消耗统计与预估费用看板**（USD/CNY 切换、自定义单价、每日/每月预算告警）；Recharts 趋势图；CSV 导出；紧凑/舒适密度切换 |
| **全局体验** | **统一工作区设置抽屉**（默认模型/思考强度/KB 参数/单价/预算告警）；**全量 JSON 备份与安全追加恢复**；`⌘K` 命令面板；**可折叠桌面侧边栏图标栏**；浅色/深色主题切换 |

## 文档目录

| 文档 | 内容说明 |
| --- | --- |
| [系统架构与技术栈](./architecture.md) | 前后端架构、目录结构、Agent Harness 引擎与智能分段检索原理 |
| [功能模块使用手册](./features.md) | 各工作台模块的操作流程、Harness 配置指南、快捷键与限制边界 |
| [服务端 API 与 SSE 规范](./api.md) | 全部 13 个 REST / SSE 接口的参数、返回结构、事件流与安全限制 |
| [数据模型与安全规则](./data-model.md) | Firestore 12 个集合 Schema、`localStorage` 本地键清单、字段上限与安全要点 |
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
