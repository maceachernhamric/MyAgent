import { ShieldCheck } from 'lucide-react';
import {
  HARNESS_PRESETS,
  type AgentHarnessConfig,
  type HarnessPresetId,
} from '../lib/agentHarness';

interface AgentHarnessPanelProps {
  value: AgentHarnessConfig;
  onChange: (next: AgentHarnessConfig) => void;
}

function splitKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export function AgentHarnessPanel({ value, onChange }: AgentHarnessPanelProps) {
  const applyPreset = (presetId: HarnessPresetId) => {
    const found = HARNESS_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    onChange({
      ...value,
      ...found.config,
    });
  };

  const patch = (partial: Partial<AgentHarnessConfig>) => {
    onChange({
      ...value,
      presetId: 'custom',
      ...partial,
    });
  };

  return (
    <div className="space-y-5">
      {/* Header Enable Switch */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="p-2 rounded-lg bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-400 shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Agent Harness 运行时护栏
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              遵循「Agent = Model + Harness」原则，在服务端实时约束执行轮次、防死循环拦截、工具失败重试、证据引用与核验闭环。
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={value.enabled}
          aria-label="启用 Harness 运行时护栏"
          onClick={() => onChange({ ...value, enabled: !value.enabled })}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
            value.enabled ? 'bg-blue-700' : 'bg-slate-300 dark:bg-slate-600'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
              value.enabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      <div className={value.enabled ? 'space-y-5' : 'space-y-5 opacity-50 pointer-events-none'}>
        {/* Quick Presets */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            一键策略预设
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {HARNESS_PRESETS.map((preset) => {
              const active = value.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {preset.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {preset.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 1. Loop & Budget Guardrails */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-4">
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            1. 执行边界与防死循环
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-400">最大推理轮次</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {value.maxToolRounds}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={value.maxToolRounds}
                onChange={(e) => patch({ maxToolRounds: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-400">工具调用上限</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {value.maxToolCalls}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={20}
                step={1}
                value={value.maxToolCalls}
                onChange={(e) => patch({ maxToolCalls: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-400">超时熔断 (秒)</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {value.timeoutSeconds}s
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={120}
                step={15}
                value={value.timeoutSeconds}
                onChange={(e) => patch({ timeoutSeconds: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={value.blockDuplicateCalls}
                onChange={(e) => patch({ blockDuplicateCalls: e.target.checked })}
                className="mt-0.5 accent-blue-700 rounded"
              />
              <span>
                <span className="font-medium text-slate-800 dark:text-slate-200 block">
                  拦截重复工具调用
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  相同参数再次调用时自动熔断并提示模型总结
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={value.toolRetryOnError}
                onChange={(e) => patch({ toolRetryOnError: e.target.checked })}
                className="mt-0.5 accent-blue-700 rounded"
              />
              <span>
                <span className="font-medium text-slate-800 dark:text-slate-200 block">
                  工具失败自动重试 1 次
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Webhook 或工具异常时自动容错重试一次
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* 2. Grounding & Output Safety */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-3.5">
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            2. 证据约束与输出规则
          </h4>

          <label className="flex items-start gap-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={value.requireCitation}
              onChange={(e) => patch({ requireCitation: e.target.checked })}
              className="mt-0.5 accent-blue-700 rounded"
            />
            <span>
              <span className="font-medium text-slate-800 dark:text-slate-200 block">
                强制引用证据来源
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                要求模型引用知识库片段 [S1] 或搜索来源，证据不足时显式拒答臆测
              </span>
            </span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                必含关键词/要素（逗号分隔）
              </label>
              <input
                type="text"
                value={value.mustIncludeKeywords.join('，')}
                onChange={(e) =>
                  patch({ mustIncludeKeywords: splitKeywords(e.target.value).slice(0, 12) })
                }
                placeholder="例如：风险提示，结论"
                className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                输出屏蔽词（逗号分隔）
              </label>
              <input
                type="text"
                value={value.blockedKeywords.join('，')}
                onChange={(e) =>
                  patch({ blockedKeywords: splitKeywords(e.target.value).slice(0, 20) })
                }
                placeholder="例如：保证收益，100%无风险"
                className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {/* 3. Evaluator-Optimizer Self-Check Gate */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              3. 核验闭环（Evaluator Gate）
            </h4>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={value.verifyEnabled}
                onChange={(e) => patch({ verifyEnabled: e.target.checked })}
                className="accent-blue-700 rounded"
              />
              <span>输出后自动 AI 核验</span>
            </label>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            每次回复生成结束后，使用轻量模型对照以下标准客观评分，并将结论记录在右侧「执行轨迹」中。
          </p>
          <textarea
            rows={2}
            value={value.verifyCriteria}
            onChange={(e) => patch({ verifyCriteria: e.target.value.slice(0, 600) })}
            placeholder="例如：回答必须包含可执行步骤、引用依据且不含虚构数据"
            className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 resize-y"
          />
          <label className="flex items-start gap-2.5 text-xs cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={value.autoReviseOnFail}
              onChange={(e) => patch({ autoReviseOnFail: e.target.checked })}
              className="mt-0.5 accent-blue-700 rounded"
            />
            <span>
              <span className="font-medium text-slate-800 dark:text-slate-200 block">
                校验未通过时自动带反馈修订 1 次
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                当本地硬规则（引用/必含词/屏蔽词）或 AI 核验未通过时，将具体问题作为反馈自动重答并复核
              </span>
            </span>
          </label>
        </div>

        {/* 4. AGENTS.md Playbook Memory */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              4. 长期准则 / Playbook 记忆（类 AGENTS.md）
            </h4>
            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
              {value.playbookRules.length}/3000
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            记录可复用的行为规范、常见坑点或输出约定；每次运行会自动作为契约注入系统上下文，不污染基础人设提示词。
          </p>
          <textarea
            rows={4}
            maxLength={3000}
            value={value.playbookRules}
            onChange={(e) => patch({ playbookRules: e.target.value })}
            placeholder={'例如：\n- 涉及金额/比率时先展示计算过程\n- 不确定的 API 字段请明确提醒用户查阅官方文档'}
            className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 resize-y"
          />
        </div>
      </div>
    </div>
  );
}
