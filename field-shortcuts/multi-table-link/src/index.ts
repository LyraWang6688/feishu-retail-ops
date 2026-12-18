import { basekit, FieldType, field, FieldComponent, FieldCode } from '@lark-base-open/faas-sdk';

const { t } = field;
const RESOLVER_URL = 'https://api.bamamei.online/api/field-shortcuts/multi-table-link/resolve';

basekit.addDomainList(['api.bamamei.online']);

type TableRef = { id: string; name: string };

const clean = (value: unknown): string => String(value ?? '').trim();

/** TableSelect 多选出参可能是 {id,name}[]、tableId[] 或逗号串，统一成 {id,name}[]。 */
function normalizeTargets(raw: unknown): TableRef[] {
  const items = Array.isArray(raw) ? raw : (raw == null || raw === '' ? [] : [raw]);
  const out: TableRef[] = [];
  const seen = new Set<string>();
  for (const item of items as any[]) {
    let ids: string[] = [];
    let name = '';
    if (typeof item === 'string') {
      ids = item.split(/[\n,，]+/).map(clean).filter(Boolean);
    } else if (item && typeof item === 'object') {
      const id = clean(item.id || item.tableId || item.value);
      if (id) ids = [id];
      name = clean(item.name || item.tableName || item.label);
    }
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: name || id });
    }
  }
  return out;
}

const asChoice = (value: unknown): string => {
  if (value && typeof value === 'object' && 'value' in (value as object)) return clean((value as any).value);
  return clean(value);
};

const errorCodeForStatus = (status: number) => {
  if (status === 401 || status === 403) return FieldCode.AuthorizationError;
  if (status === 429) return FieldCode.RateLimit;
  if (status === 400) return FieldCode.ConfigError;
  return FieldCode.Error;
};

const shortPreview = (results: any[]): string => results.slice(0, 3).map((row) => {
  const name = clean(row?.tableName);
  const display = clean(row?.display) || clean(row?.recordId);
  return name ? name + '：' + display : display;
}).join('；');

const summarize = (payload: any): { summary: string; count: number; refs: string } => {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const total = Number(payload?.total);
  const count = Number.isFinite(total) ? total : results.length;
  let summary = count === 0
    ? t('noResult')
    : (results.length === 1 && count === 1
      ? shortPreview(results)
      : t('summaryMany').replace('{count}', String(count)).replace('{preview}', shortPreview(results)));
  if (payload?.truncated) summary += t('truncated').replace('{shown}', String(results.length));
  const refs = results.map((row: any) => [clean(row?.tableId), clean(row?.recordId), clean(row?.display)].join('\t')).join('\n');
  return { summary, count, refs };
};

basekit.addField({
  i18n: {
    messages: {
      'zh-CN': {
        targetTables: '关联数据表（可多选）',
        targetTablesPlaceholder: '选择一张或多张要关联的数据表',
        matchSource: '当前记录匹配字段（可选）',
        matchTarget: '目标表匹配字段名（可选）',
        matchTargetPlaceholder: '例如：关联采购',
        scopeMode: '可关联的记录范围',
        scopeAll: '所有记录',
        scopeSpecified: '指定记录',
        recordIds: '指定记录 ID（仅「指定记录」时填）',
        recordIdsPlaceholder: 'recXXXX, recYYYY（逗号、空格或换行分隔）',
        selectionMode: '选择方式',
        single: '单选（只取匹配到的第一条）',
        multiple: '多选（最多 500 条）',
        displayField: '展示字段名（可选）',
        displayFieldPlaceholder: '留空 = 显示 record_id',
        resolverToken: '解析服务访问令牌',
        resolverTokenPlaceholder: '与服务器 FIELD_SHORTCUT_RESOLVER_TOKEN 相同',
        summaryLabel: '关联结果',
        countLabel: '条数',
        refsLabel: '引用明细',
        noResult: '未找到关联记录',
        summaryMany: '共 {count} 条：{preview}',
        truncated: '（仅显示前 {shown} 条）',
      },
      'en-US': {
        targetTables: 'Linked tables (multiple)',
        targetTablesPlaceholder: 'Select one or more tables',
        matchSource: 'Current-record match field (optional)',
        matchTarget: 'Target match field name (optional)',
        matchTargetPlaceholder: 'e.g. 关联采购',
        scopeMode: 'Linkable record scope',
        scopeAll: 'All records',
        scopeSpecified: 'Specified records',
        recordIds: 'Record IDs (specified scope only)',
        recordIdsPlaceholder: 'recXXXX, recYYYY (comma/space/newline separated)',
        selectionMode: 'Selection mode',
        single: 'Single (first match only)',
        multiple: 'Multiple (up to 500)',
        displayField: 'Display field (optional)',
        displayFieldPlaceholder: 'blank = record_id',
        resolverToken: 'Resolver access token',
        resolverTokenPlaceholder: 'Same as FIELD_SHORTCUT_RESOLVER_TOKEN on the server',
        summaryLabel: 'Linked records',
        countLabel: 'Count',
        refsLabel: 'References',
        noResult: 'No linked records found',
        summaryMany: '{count} records: {preview}',
        truncated: ' (showing first {shown})',
      },
    },
  },
  formItems: [
    {
      key: 'targetTables',
      label: t('targetTables'),
      component: FieldComponent.TableSelect,
      props: { mode: 'multiple', placeholder: t('targetTablesPlaceholder') },
      validator: { required: true },
    },
    {
      key: 'matchSource',
      label: t('matchSource'),
      component: FieldComponent.FieldSelect,
      props: {},
    },
    {
      key: 'matchTarget',
      label: t('matchTarget'),
      component: FieldComponent.Input,
      props: { placeholder: t('matchTargetPlaceholder') },
    },
    {
      key: 'scopeMode',
      label: t('scopeMode'),
      component: FieldComponent.SingleSelect,
      props: { options: [{ label: t('scopeAll'), value: 'all' }, { label: t('scopeSpecified'), value: 'specified' }] },
      defaultValue: 'all',
      validator: { required: true },
    },
    {
      key: 'recordIds',
      label: t('recordIds'),
      component: FieldComponent.Input,
      props: { placeholder: t('recordIdsPlaceholder') },
    },
    {
      key: 'selectionMode',
      label: t('selectionMode'),
      component: FieldComponent.SingleSelect,
      props: { options: [{ label: t('single'), value: 'single' }, { label: t('multiple'), value: 'multiple' }] },
      defaultValue: 'single',
      validator: { required: true },
    },
    {
      key: 'displayField',
      label: t('displayField'),
      component: FieldComponent.Input,
      props: { placeholder: t('displayFieldPlaceholder') },
    },
    {
      key: 'resolverToken',
      label: t('resolverToken'),
      component: FieldComponent.Input,
      props: { placeholder: t('resolverTokenPlaceholder') },
      validator: { required: true },
    },
  ],
  resultType: {
    type: FieldType.Object,
    extra: {
      icon: { light: 'https://api.bamamei.online/workbench/assets/field-shortcut/multi-table-link-icon.png' },
      properties: [
        { key: 'summary', type: FieldType.Text, label: t('summaryLabel'), primary: true },
        { key: 'count', type: FieldType.Number, label: t('countLabel') },
        { key: 'refs', type: FieldType.Text, label: t('refsLabel'), hidden: true, isGroupByKey: true },
      ],
    },
  },
  execute: async (formItemParams: Record<string, unknown>, context: any) => {
    try {
      const targets = normalizeTargets(formItemParams.targetTables);
      const selectionMode = asChoice(formItemParams.selectionMode) || 'single';
      const scopeMode = asChoice(formItemParams.scopeMode) || 'all';
      if (!targets.length) {
        console.log('[multi-table-link] targetTables is empty');
        return { code: FieldCode.ConfigError };
      }
      const sourceValue = formItemParams.matchSource;
      const payload = {
        targets,
        selectionMode,
        scopeMode,
        recordIds: clean(formItemParams.recordIds),
        matchTarget: clean(formItemParams.matchTarget),
        sourceValue: sourceValue === undefined ? null : sourceValue,
        displayField: clean(formItemParams.displayField),
      };
      const response = await context.fetch(RESOLVER_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + clean(formItemParams.resolverToken),
        },
        body: JSON.stringify(payload),
      });
      const text = await response.text();
      let parsed: any = null;
      try { parsed = JSON.parse(text); } catch (_) { parsed = null; }
      if (!response.ok || !parsed || parsed.success !== true) {
        console.log('[multi-table-link] resolver failed', JSON.stringify({ status: response.status, body: String(text).slice(0, 500) }));
        return { code: errorCodeForStatus(Number(response.status)) };
      }
      const data = summarize(parsed);
      return { code: FieldCode.Success, data };
    } catch (error) {
      console.log('[multi-table-link] execute error', String(error));
      return { code: FieldCode.Error };
    }
  },
});

export default basekit;

