import { ArrowRight, BookOpen, Cpu, Moon, Search, Sliders, Sun, Terminal } from 'lucide-react';
import {
  HERO_IMAGE,
  STARTER_AGENT_TEMPLATES,
  CATEGORY_LABELS,
  TOOL_NAME_MAP,
} from '../lib/toolsCatalog';
import { AgentAvatar } from './AgentAvatar';

interface LandingViewProps {
  signingIn: boolean;
  authError: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onSignIn: () => void;
}

export function LandingView({
  signingIn,
  authError,
  isDark,
  onToggleTheme,
  onSignIn,
}: LandingViewProps) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar Contract: Brand wordmark — 4 concise single-line nav links — 1 primary CTA */}
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            灵枢 Agent
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a
              href="#capabilities"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              核心能力
            </a>
            <a
              href="#templates"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              预设模板
            </a>
            <a
              href="#tools"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              内置工具
            </a>
            <a
              href="#workflow"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              执行流程
            </a>
          </nav>

          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {signingIn ? '登录中...' : '使用 Google 登录'}
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Split */}
        <section className="max-w-7xl mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-medium text-blue-700 dark:text-blue-400 tracking-tight">
                AI Agent 构建与编排工作台
              </p>
              <h1 className="mt-3 text-4xl lg:text-[3.25rem] font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.14] text-balance">
                把提示词、知识库与工具，编排为可靠的专属智能体
              </h1>
              <p className="mt-5 text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
                在一个清爽可控的工作台里创建自定义 AI Agent、挂载团队参考文档、接入联网搜索与服务端函数，并通过回归评测集持续验证输出质量。
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={signingIn}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>{signingIn ? '正在连接账号...' : '进入工作台'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#templates"
                  className="px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  浏览预设模板
                </a>
              </div>

              {authError && (
                <p className="mt-4 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">
                  {authError}
                </p>
              )}
            </div>

            <div className="lg:col-span-6">
              <div className="w-full h-72 sm:h-96 lg:h-full min-h-[340px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                <img
                  src={HERO_IMAGE}
                  alt="模块化 AI 工作台概念视觉"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities Row */}
        <section
          id="capabilities"
          className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="max-w-7xl mx-auto px-6 py-16">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                从配置到可观测执行的完整链路
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                所有智能体定义、知识库文档、评测集、多轮对话与执行记录都会安全保存在你的专属云端空间中。
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <Sliders className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  可视化 Agent 配置
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  自由编辑系统指令、版本快照与逐行 Diff 对比，按需切换 Gemini 模型与推理深度。
                </p>
              </div>
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <Search className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  多工具协同调用
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  原生支持 Google 实时搜索、网页正文解读，以及计算、时区、文本统计与 JSON 校验函数。
                </p>
              </div>
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <BookOpen className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  知识库按需挂载
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  支持上传本地 PDF/Markdown 文档或粘贴网页链接自动抓取正文，一键挂载至智能体。
                </p>
              </div>
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <Terminal className="w-5 h-5 text-blue-700 dark:text-blue-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  评测集与轨迹追踪
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  内置批量回归评测集与耗时/成功率趋势图，实时审查每次推理步骤与工具调用。
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Templates Preview */}
        <section
          id="templates"
          className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
        >
          <div className="max-w-7xl mx-auto px-6 py-16">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  开箱即用的智能体模板
                </h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  登录后可一键导入以下模板，也可以在此基础上自由微调指令与工具组合。
                </p>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="text-sm font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                登录后一键导入 →
              </button>
            </div>

            <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
              {STARTER_AGENT_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.name}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col"
                >
                  <div className="flex items-start gap-3.5">
                    <AgentAvatar name={tpl.name} avatarKey={tpl.avatarKey} size="md" />
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {tpl.name}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {CATEGORY_LABELS[tpl.category]}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{tpl.enabledTools.length} 项工具</span>
                      </p>
                    </div>
                  </div>
                  <p className="mt-4 text-sm text-slate-600 dark:text-slate-400 leading-relaxed flex-1">
                    {tpl.description}
                  </p>
                  <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tpl.enabledTools.map((t) => TOOL_NAME_MAP[t] || t).join(' · ')}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Built-in Tools & Workflow */}
        <section
          id="tools"
          className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="max-w-7xl mx-auto px-6 py-16">
            <div id="workflow" className="grid grid-cols-1 lg:grid-cols-12 gap-10">
              <div className="lg:col-span-5">
                <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  清晰的三步编排工作流
                </h2>
                <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  不依赖复杂节点连线，聚焦真正影响输出质量的三个要素：角色指令、事实上下文与可验证工具。
                </p>
              </div>
              <div className="lg:col-span-7 divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
                <div className="py-5 flex items-start gap-4">
                  <span className="text-sm font-mono font-medium text-blue-700 dark:text-blue-400 tabular-nums shrink-0 mt-0.5">
                    01.
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      定义角色与推理策略
                    </h3>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      编写系统指令，按任务复杂度在 Gemini Helium 与 Gemini 3.5 Flash Lite 之间切换。
                    </p>
                  </div>
                </div>
                <div className="py-5 flex items-start gap-4">
                  <span className="text-sm font-mono font-medium text-blue-700 dark:text-blue-400 tabular-nums shrink-0 mt-0.5">
                    02.
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      挂载知识文档与实时工具
                    </h3>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      勾选所需参考文档与工具函数，服务端自动完成多轮工具调用、结果回填与来源引用提取。
                    </p>
                  </div>
                </div>
                <div className="py-5 flex items-start gap-4">
                  <span className="text-sm font-mono font-medium text-blue-700 dark:text-blue-400 tabular-nums shrink-0 mt-0.5">
                    03.
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      对话调试、回归评测与留存日志
                    </h3>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      实时检查每次运行的思考步骤与工具耗时，并通过评测集定量验证每次改动的效果。
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
        <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <Cpu className="w-3.5 h-3.5 text-slate-400" />
            <span>灵枢 Agent 工作台</span>
          </div>
          <div className="flex items-center gap-4">
            <span>所有配置、知识库与执行记录均按用户账号独立隔离保存</span>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="切换浅色或深色模式"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{isDark ? '浅色' : '深色'}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
