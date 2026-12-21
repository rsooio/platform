import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BarChart3, Database, Pencil, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { dataApi, dbApi, errorText } from '../api.ts';
import type { PlatformRecord, Row } from '../types.ts';
import { CodeEditor } from './CodeEditor.tsx';
import { Modal, btn, btnDanger, btnPrimary, cx, inputCls } from '../ui.tsx';

type FieldType = 'string' | 'text' | 'number' | 'boolean' | 'date' | 'json';

interface ModelField {
  name: string;
  type: FieldType;
  label?: string;
  required?: boolean;
  default?: unknown;
}

const DEFAULT_FIELDS_JSON = JSON.stringify(
  [{ name: 'title', type: 'string', label: '标题', required: true }],
  null,
  2,
);

function getFields(model: PlatformRecord): ModelField[] {
  return Array.isArray(model.config?.fields) ? (model.config.fields as ModelField[]) : [];
}

function formatTime(value: number | string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function StatCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
    </div>
  );
}

function renderCell(value: unknown) {
  if (value === null || value === undefined) return <span className="text-slate-300">—</span>;
  if (typeof value === 'boolean') {
    return (
      <span
        className={cx(
          'inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium',
          value ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500',
        )}
      >
        {value ? 'true' : 'false'}
      </span>
    );
  }
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return (
    <span
      className={cx('block max-w-[280px] truncate', typeof value === 'object' && 'font-mono text-xs text-slate-600')}
      title={text}
    >
      {text}
    </span>
  );
}

function toFormValues(fields: ModelField[], row: Row | null): Record<string, any> {
  const values: Record<string, any> = {};
  for (const field of fields) {
    const source = row ? row[field.name] : field.default;
    switch (field.type) {
      case 'boolean':
        values[field.name] = source === undefined || source === null ? false : !!source;
        break;
      case 'number':
        values[field.name] = source === undefined || source === null ? '' : String(source);
        break;
      case 'json':
        values[field.name] = source === undefined || source === null ? '' : JSON.stringify(source, null, 2);
        break;
      default:
        values[field.name] = source === undefined || source === null ? '' : String(source);
    }
  }
  return values;
}

function RowFieldInput({
  field,
  value,
  onChange,
}: {
  field: ModelField;
  value: any;
  onChange: (value: any) => void;
}) {
  if (field.type === 'boolean') {
    return (
      <span className="flex h-[36px] items-center">
        <input
          type="checkbox"
          className="h-4 w-4 accent-blue-600"
          checked={!!value}
          onChange={(e) => onChange(e.target.checked)}
        />
      </span>
    );
  }
  if (field.type === 'text' || field.type === 'json') {
    return (
      <textarea
        className={cx(inputCls, 'font-mono text-xs', field.type === 'json' && 'font-mono')}
        rows={field.type === 'json' ? 5 : 3}
        value={value}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  if (field.type === 'number') {
    return (
      <input
        type="number"
        step="any"
        className={inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  if (field.type === 'date') {
    return (
      <input
        type="date"
        className={inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return <input className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} />;
}

interface RowModalProps {
  appKey: string;
  model: PlatformRecord;
  fields: ModelField[];
  row: Row | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

function RowModal({ appKey, model, fields, row, onClose, onSaved, notify }: RowModalProps) {
  const [values, setValues] = useState<Record<string, any>>(() => toFormValues(fields, row));
  const [saving, setSaving] = useState(false);

  const setValue = (name: string, value: any) => {
    setValues((current) => ({ ...current, [name]: value }));
  };

  const submit = async () => {
    const payload: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = values[field.name];
      const label = field.label || field.name;
      if (field.type === 'boolean') {
        payload[field.name] = !!raw;
        continue;
      }
      if (field.type === 'number') {
        if (raw === '' || raw === undefined || raw === null) continue;
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          notify(`字段「${label}」必须是数字`, 'error');
          return;
        }
        payload[field.name] = num;
        continue;
      }
      if (field.type === 'json') {
        if (raw === '' || raw === undefined || raw === null) continue;
        try {
          payload[field.name] = JSON.parse(raw);
        } catch {
          notify(`字段「${label}」不是合法的 JSON`, 'error');
          return;
        }
        continue;
      }
      if (field.type === 'date') {
        if (raw === '' || raw === undefined) {
          if (row) payload[field.name] = field.required ? '' : null;
          continue;
        }
        payload[field.name] = raw;
        continue;
      }
      // string / text
      if ((raw === '' || raw === undefined) && !row) continue;
      payload[field.name] = raw ?? '';
    }

    setSaving(true);
    try {
      const body = row?.id ? { ...payload, id: row.id } : payload;
      await dbApi.saveRow(appKey, model.name, body);
      await onSaved();
      notify(row ? '记录已更新' : '记录已新增');
      onClose();
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={row ? '编辑记录' : '新增记录'} onClose={onClose} wide>
      {fields.length === 0 ? (
        <p className="text-sm text-slate-500">该模型没有字段，请先在「模型定义」中添加字段。</p>
      ) : (
        <div className="flex flex-col gap-4">
          {fields.map((field) => (
            <label key={field.name} className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">
                {field.label || field.name}{' '}
                <span className="font-normal text-slate-400">({field.type})</span>
                {field.required ? <span className="text-red-500"> *</span> : null}
              </span>
              <RowFieldInput
                field={field}
                value={values[field.name]}
                onChange={(value) => setValue(field.name, value)}
              />
            </label>
          ))}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={btn} onClick={onClose}>
          取消
        </button>
        <button type="button" className={btnPrimary} disabled={saving} onClick={() => void submit()}>
          <Save size={14} /> 保存
        </button>
      </div>
    </Modal>
  );
}

interface DatabaseViewProps {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function DatabaseView({ records, reload, notify }: DatabaseViewProps) {
  const { appKey = '', model: modelParam } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedName = modelParam ?? null;
  const tab: 'data' | 'schema' = searchParams.get('tab') === 'schema' ? 'schema' : 'data';
  const setTab = (next: 'data' | 'schema') => {
    const nextParams = new URLSearchParams(searchParams);
    if (next === 'schema') nextParams.set('tab', 'schema');
    else nextParams.delete('tab');
    setSearchParams(nextParams, { replace: true });
  };

  const models = useMemo(
    () =>
      records
        .filter((rec) => rec.type === 'model' && rec.appKey === appKey)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [records, appKey],
  );

  const [rows, setRows] = useState<Row[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [search, setSearch] = useState('');
  const [schemaText, setSchemaText] = useState('');
  const [rowModal, setRowModal] = useState<{ row: Row | null } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newModelName, setNewModelName] = useState('');
  const [newModelFields, setNewModelFields] = useState(DEFAULT_FIELDS_JSON);

  const selectedModel = models.find((model) => model.name === selectedName) ?? null;
  const fields = selectedModel ? getFields(selectedModel) : [];

  const stats = useMemo(() => {
    const days: Array<{ key: string; label: string; count: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      days.push({ key: day.toDateString(), label: `${day.getMonth() + 1}/${day.getDate()}`, count: 0 });
    }
    const byDay = new Map(days.map((day) => [day.key, day]));
    for (const row of rows) {
      const day = byDay.get(new Date(row.createdAt).toDateString());
      if (day) day.count += 1;
    }
    return {
      days,
      today: days[days.length - 1]?.count ?? 0,
      max: Math.max(1, ...days.map((day) => day.count)),
    };
  }, [rows]);

  const q = search.trim().toLowerCase();
  const filteredRows = rows.filter((row) => {
    if (!q) return true;
    const cells = [row.id, ...fields.map((field) => row[field.name])];
    return cells.some((value) => {
      if (value === null || value === undefined) return false;
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      return text.toLowerCase().includes(q);
    });
  });

  const loadRows = async (name: string) => {
    setLoadingRows(true);
    try {
      const res = await dbApi.rows(appKey, name);
      setRows(res.rows);
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setLoadingRows(false);
    }
  };

  const selectModel = (model: PlatformRecord) => {
    navigate(`/apps/${encodeURIComponent(appKey)}/database/${encodeURIComponent(model.name)}`);
  };

  // 选中的模型由 URL（/apps/:appKey/database/:model）决定
  useEffect(() => {
    if (!selectedName) {
      setRows([]);
      setSchemaText('');
      setSearch('');
      return;
    }
    const model = records.find((rec) => rec.type === 'model' && rec.appKey === appKey && rec.name === selectedName);
    if (!model) {
      setRows([]);
      setSchemaText('');
      return;
    }
    setSearch('');
    setRows([]);
    setSchemaText(JSON.stringify(getFields(model), null, 2));
    void loadRows(selectedName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appKey, selectedName, selectedModel?.id]);

  const createModel = async () => {
    const name = newModelName.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      notify('模型名只能包含字母、数字、下划线，且不能以数字开头', 'error');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(newModelFields || '[]');
    } catch {
      notify('字段定义不是合法的 JSON', 'error');
      return;
    }
    if (!Array.isArray(parsed)) {
      notify('字段定义必须是 JSON 数组', 'error');
      return;
    }
    try {
      const rec = await dataApi.save({ type: 'model', appKey, name, config: { fields: parsed }, code: '' });
      await reload();
      setCreateOpen(false);
      setNewModelName('');
      setNewModelFields(DEFAULT_FIELDS_JSON);
      navigate(`/apps/${encodeURIComponent(appKey)}/database/${encodeURIComponent(rec.name)}?tab=schema`);
      notify(`已创建模型 ${rec.name}`);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const removeModel = async () => {
    if (!selectedModel) return;
    if (!window.confirm(`确定删除模型「${selectedModel.name}」吗？该模型的全部数据也会被删除。`)) return;
    try {
      await dataApi.remove(selectedModel.id);
      await reload();
      navigate(`/apps/${encodeURIComponent(appKey)}/database`);
      notify('已删除模型');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const saveSchema = async () => {
    if (!selectedModel) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(schemaText || '[]');
    } catch {
      notify('模型定义不是合法的 JSON', 'error');
      return;
    }
    if (!Array.isArray(parsed)) {
      notify('模型定义必须是字段数组', 'error');
      return;
    }
    try {
      const rec = await dataApi.save({
        id: selectedModel.id,
        type: 'model',
        appKey,
        name: selectedModel.name,
        config: { fields: parsed },
        code: '',
      });
      await reload();
      setSchemaText(JSON.stringify(getFields(rec), null, 2));
      notify('模型定义已保存');
      void loadRows(rec.name);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const deleteRow = async (row: Row) => {
    if (!selectedModel) return;
    if (!window.confirm('确定删除这条记录吗？')) return;
    try {
      await dbApi.removeRow(appKey, selectedModel.name, row.id);
      await loadRows(selectedModel.name);
      notify('记录已删除');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-3">
          <h2 className="text-sm font-semibold text-slate-800">数据库</h2>
          <button
            type="button"
            className={cx(btnPrimary, 'px-2.5 py-1 text-xs')}
            onClick={() => {
              setNewModelName('');
              setNewModelFields(DEFAULT_FIELDS_JSON);
              setCreateOpen(true);
            }}
          >
            <Plus size={13} /> 新建
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {models.length === 0 ? (
            <p className="p-3 text-sm text-slate-400">暂无数据模型</p>
          ) : (
            models.map((model) => (
              <button
                key={model.id}
                type="button"
                onClick={() => selectModel(model)}
                className={cx(
                  'mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition',
                  selectedName === model.name ? 'bg-blue-50 text-blue-700' : 'hover:bg-slate-100',
                )}
              >
                <Database size={14} className="shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">{model.name}</span>
                <span className="shrink-0 text-xs text-slate-500">{getFields(model).length}</span>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-50">
        {!selectedModel ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            未选择模型
          </div>
        ) : (
          <>
            <div className="border-b border-slate-200 px-6 pt-5">
              <div className="mx-auto w-full max-w-6xl">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <h1 className="flex items-center gap-2 font-mono text-xl font-semibold text-slate-900">
                    <Database size={18} className="text-slate-400" />
                    {selectedModel.name}
                  </h1>
                  <div className="flex items-center gap-2">
                    <button type="button" className={btn} onClick={() => void loadRows(selectedModel.name)}>
                      <RefreshCw size={14} /> 刷新数据
                    </button>
                    <button type="button" className={btnDanger} onClick={() => void removeModel()}>
                      <Trash2 size={14} /> 删除模型
                    </button>
                  </div>
                </div>

                <div className="flex gap-1">
                  <button
                    type="button"
                    className={cx(
                      'border-b-2 px-4 py-2 text-sm font-medium transition',
                      tab === 'data'
                        ? 'border-blue-600 text-blue-600'
                        : 'border-transparent text-slate-500 hover:text-slate-800',
                    )}
                    onClick={() => setTab('data')}
                  >
                    数据
                  </button>
                  <button
                    type="button"
                    className={cx(
                      'border-b-2 px-4 py-2 text-sm font-medium transition',
                      tab === 'schema'
                        ? 'border-blue-600 text-blue-600'
                        : 'border-transparent text-slate-500 hover:text-slate-800',
                    )}
                    onClick={() => setTab('schema')}
                  >
                    模型定义
                  </button>
                </div>
              </div>
            </div>

            {tab === 'schema' ? (
              <div className="flex min-h-0 flex-1 flex-col bg-white">
                <div className="border-b border-slate-200 px-4 py-2 font-mono text-xs text-slate-500">
                  type: string | text | number | boolean | date | json
                </div>
                <div className="min-h-0 flex-1">
                  <CodeEditor
                    value={schemaText}
                    onChange={setSchemaText}
                    language="json"
                    path={`file:///platform/__models__/${selectedModel.id}.json`}
                    className="h-full"
                  />
                </div>
                <div className="flex justify-end border-t border-slate-200 px-4 py-3">
                  <button type="button" className={btnPrimary} onClick={() => void saveSchema()}>
                    <Save size={14} /> 保存模型定义
                  </button>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                <div className="mx-auto w-full max-w-6xl">
                <div className="mb-4 grid grid-cols-3 gap-3">
                  <StatCard label="记录数" value={rows.length} />
                  <StatCard label="字段数" value={fields.length} />
                  <StatCard label="今日新增" value={stats.today} />
                </div>

                <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4">
                  <div className="mb-3 flex items-center gap-1.5 text-sm font-medium text-slate-700">
                    <BarChart3 size={15} /> 最近 7 天新增
                  </div>
                  <div className="flex h-32 items-stretch gap-2">
                    {stats.days.map((day) => (
                      <div key={day.key} className="flex h-full min-w-0 flex-1 flex-col items-center gap-1">
                        <span className="text-[11px] text-slate-500">{day.count}</span>
                        <div className="flex min-h-0 w-full flex-1 items-end justify-center">
                          <div
                            className="w-full max-w-10 rounded-t bg-blue-500/80"
                            style={{
                              height: `${day.count === 0 ? 2 : Math.max(8, Math.round((day.count / stats.max) * 100))}%`,
                            }}
                          />
                        </div>
                        <span className="text-[11px] text-slate-400">{day.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                    <input
                      className={cx(inputCls, 'max-w-xs')}
                      placeholder="搜索数据…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <div className="flex items-center gap-2">
                      {loadingRows ? <span className="text-xs text-slate-400">加载中…</span> : null}
                      <button
                        type="button"
                        className={btnPrimary}
                        disabled={fields.length === 0}
                        onClick={() => setRowModal({ row: null })}
                      >
                        <Plus size={14} /> 新增记录
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-xs text-slate-500">
                        <tr>
                          <th className="whitespace-nowrap px-4 py-2.5 font-medium">ID</th>
                          {fields.map((field) => (
                            <th key={field.name} className="whitespace-nowrap px-4 py-2.5 font-medium">
                              {field.label || field.name}
                              {field.required ? <span className="text-red-400"> *</span> : null}
                            </th>
                          ))}
                          <th className="whitespace-nowrap px-4 py-2.5 font-medium">更新时间</th>
                          <th className="px-4 py-2.5 text-right font-medium">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={fields.length + 3}
                              className="px-4 py-10 text-center text-sm text-slate-400"
                            >
                              {rows.length === 0 ? '暂无数据' : '没有匹配的记录'}
                            </td>
                          </tr>
                        ) : (
                          filteredRows.map((row) => (
                            <tr key={row.id} className="hover:bg-slate-50/60">
                              <td
                                className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-slate-500"
                                title={row.id}
                              >
                                {row.id}
                              </td>
                              {fields.map((field) => (
                                <td key={field.name} className="px-4 py-2.5">
                                  {renderCell(row[field.name])}
                                </td>
                              ))}
                              <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">
                                {formatTime(row.updatedAt)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-right">
                                <div className="inline-flex gap-1.5">
                                  <button
                                    type="button"
                                    className={cx(btn, 'px-2 py-1 text-xs')}
                                    onClick={() => setRowModal({ row })}
                                  >
                                    <Pencil size={13} /> 编辑
                                  </button>
                                  <button
                                    type="button"
                                    className={cx(btnDanger, 'px-2 py-1 text-xs')}
                                    onClick={() => void deleteRow(row)}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {createOpen ? (
        <Modal title="新建数据模型" onClose={() => setCreateOpen(false)}>
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">模型名称</span>
              <input
                autoFocus
                className={cx(inputCls, 'font-mono')}
                placeholder="例如 posts"
                value={newModelName}
                spellCheck={false}
                onChange={(e) => setNewModelName(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">字段定义（JSON 数组）</span>
              <textarea
                className={cx(inputCls, 'h-40 font-mono text-xs')}
                value={newModelFields}
                spellCheck={false}
                onChange={(e) => setNewModelFields(e.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setCreateOpen(false)}>
                取消
              </button>
              <button type="button" className={btnPrimary} onClick={() => void createModel()}>
                <Plus size={14} /> 创建模型
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {rowModal && selectedModel ? (
        <RowModal
          key={rowModal.row?.id ?? 'new'}
          appKey={appKey}
          model={selectedModel}
          fields={fields}
          row={rowModal.row}
          onClose={() => setRowModal(null)}
          onSaved={async () => {
            await loadRows(selectedModel.name);
            await reload();
          }}
          notify={notify}
        />
      ) : null}
    </div>
  );
}
