import { useMemo, useState } from 'react';
import { FileText, Pencil, Plus, Send, Trash2, X } from 'lucide-react';
import {
  BUILT_IN_TEMPLATES,
  PromptTemplate,
  extractTemplateVars,
  loadCustomPromptTemplates,
  renderPromptTemplate,
  saveCustomPromptTemplates,
} from '../lib/promptTemplates';

interface PromptTemplateDrawerProps {
  open: boolean;
  onClose: () => void;
  onInsert: (text: string) => void;
  onSendNow: (text: string) => void;
  disabled?: boolean;
}

export function PromptTemplateDrawer({
  open,
  onClose,
  onInsert,
  onSendNow,
  disabled,
}: PromptTemplateDrawerProps) {
  const [customTemplates, setCustomTemplates] = useState<PromptTemplate[]>(() =>
    loadCustomPromptTemplates()
  );
  const allTemplates = useMemo(
    () => [...customTemplates, ...BUILT_IN_TEMPLATES],
    [customTemplates]
  );

  const [selectedId, setSelectedId] = useState<string>(BUILT_IN_TEMPLATES[0].id);
  const [values, setValues] = useState<Record<string, string>>({});
  const [editingMode, setEditingMode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState('自定义');
  const [draftContent, setDraftContent] = useState('');
  const [formError, setFormError] = useState('');

  const selectedTemplate = useMemo(
    () => allTemplates.find((t) => t.id === selectedId) || allTemplates[0],
    [allTemplates, selectedId]
  );

  const vars = useMemo(
    () => (selectedTemplate ? extractTemplateVars(selectedTemplate.content) : []),
    [selectedTemplate]
  );

  const rendered = useMemo(
    () => (selectedTemplate ? renderPromptTemplate(selectedTemplate.content, values) : ''),
    [selectedTemplate, values]
  );

  if (!open) return null;

  const selectTemplate = (tpl: PromptTemplate) => {
    setSelectedId(tpl.id);
    setEditingMode(false);
    setFormError('');
    const defaults: Record<string, string> = {};
    for (const v of extractTemplateVars(tpl.content)) {
      defaults[v.name] = v.defaultValue;
    }
    setValues(defaults);
  };

  const startCreate = () => {
    setEditingMode(true);
    setEditingId(null);
    setDraftName('');
    setDraftCategory('自定义');
    setDraftContent('请针对「{{主题}}」输出一份面向 {{受众:团队成员}} 的结构化方案，重点包含：{{要点}}。');
    setFormError('');
  };

  const startEdit = (tpl: PromptTemplate) => {
    setEditingMode(true);
    setEditingId(tpl.id);
    setDraftName(tpl.name);
    setDraftCategory(tpl.category);
    setDraftContent(tpl.content);
    setFormError('');
  };

  const handleSaveTemplate = () => {
    const name = draftName.trim();
    const content = draftContent.trim();
    if (!name || !content) {
      setFormError('请填写模板名称和正文内容。');
      return;
    }
    let next: PromptTemplate[];
    let targetId = editingId;
    if (editingId) {
      next = customTemplates.map((t) =>
        t.id === editingId
          ? { ...t, name, category: draftCategory.trim() || '自定义', content }
          : t
      );
    } else {
      targetId = `tpl_${Date.now()}`;
      next = [
        {
          id: targetId,
          name,
          category: draftCategory.trim() || '自定义',
          content,
          isBuiltIn: false,
        },
        ...customTemplates,
      ];
    }
    setCustomTemplates(next);
    saveCustomPromptTemplates(next);
    setEditingMode(false);
    setFormError('');
    if (targetId) {
      setSelectedId(targetId);
      const defaults: Record<string, string> = {};
      for (const v of extractTemplateVars(content)) defaults[v.name] = v.defaultValue;
      setValues(defaults);
    }
  };

  const handleDeleteTemplate = (id: string) => {
    const next = customTemplates.filter((t) => t.id !== id);
    setCustomTemplates(next);
    saveCustomPromptTemplates(next);
    if (selectedId === id) {
      const fallback = next[0] || BUILT_IN_TEMPLATES[0];
      if (fallback) selectTemplate(fallback);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 dark:bg-black/65 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-4xl max-h-[85vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              变量模板库
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              支持 <span className="font-mono">{'{{变量名}}'}</span> 或{' '}
              <span className="font-mono">{'{{变量名:默认值}}'}</span> 语法，表单填充后一键发送
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={startCreate}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建模板</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭模板库"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Template List */}
          <div className="md:w-64 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-3 space-y-1.5 shrink-0 max-h-48 md:max-h-none bg-slate-50/50 dark:bg-slate-950/30">
            {allTemplates.map((tpl) => {
              const active = !editingMode && selectedTemplate?.id === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => selectTemplate(tpl)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'bg-white dark:bg-slate-800 border-blue-300 dark:border-blue-700 shadow-xs'
                      : 'border-transparent hover:bg-white dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {tpl.name}
                    </span>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                      {tpl.isBuiltIn ? '预置' : tpl.category}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                    {tpl.content}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Right Panel: Form or Editor */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5">
            {editingMode ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="sm:col-span-2 block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      模板名称
                    </span>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder="例如：周报总结生成器"
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      分类
                    </span>
                    <input
                      type="text"
                      value={draftCategory}
                      onChange={(e) => setDraftCategory(e.target.value)}
                      placeholder="自定义"
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    模板内容
                  </span>
                  <textarea
                    rows={8}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    placeholder="输入提示词，使用 {{变量名}} 或 {{变量名:默认值}} 定义可填写字段..."
                    className="w-full px-3 py-2.5 text-xs leading-relaxed bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </label>

                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  已识别变量：
                  {extractTemplateVars(draftContent).length > 0
                    ? extractTemplateVars(draftContent)
                        .map((v) => v.name)
                        .join('、')
                    : '暂无变量占位符'}
                </div>

                {formError && (
                  <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/70 rounded-lg">
                    {formError}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleSaveTemplate}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
                  >
                    保存模板
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMode(false)}
                    className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : selectedTemplate ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {selectedTemplate.name}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {selectedTemplate.category} · {vars.length} 个可填变量
                    </p>
                  </div>
                  {!selectedTemplate.isBuiltIn && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(selectedTemplate)}
                        title="编辑模板"
                        className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(selectedTemplate.id)}
                        title="删除模板"
                        className="p-1.5 text-slate-500 hover:text-red-700 dark:text-slate-400 dark:hover:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {vars.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {vars.map((v) => {
                      const isLong = /内容|记录|代码|文本|资料/.test(v.name);
                      return (
                        <label
                          key={v.name}
                          className={`block space-y-1 ${isLong ? 'sm:col-span-2' : ''}`}
                        >
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            {v.name}
                            {v.defaultValue && (
                              <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                                默认：{v.defaultValue}
                              </span>
                            )}
                          </span>
                          {isLong ? (
                            <textarea
                              rows={3}
                              value={values[v.name] ?? ''}
                              onChange={(e) =>
                                setValues((prev) => ({ ...prev, [v.name]: e.target.value }))
                              }
                              placeholder={v.defaultValue || `请输入${v.name}...`}
                              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                            />
                          ) : (
                            <input
                              type="text"
                              value={values[v.name] ?? ''}
                              onChange={(e) =>
                                setValues((prev) => ({ ...prev, [v.name]: e.target.value }))
                              }
                              placeholder={v.defaultValue || `请输入${v.name}...`}
                              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    实时渲染预览
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-44 overflow-y-auto">
                    {rendered}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onInsert(rendered);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>填入输入框</span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled || !rendered.trim()}
                    onClick={() => {
                      onSendNow(rendered);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>直接发送</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
