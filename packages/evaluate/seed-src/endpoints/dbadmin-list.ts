import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const appKey = ctx.params.appKey;
  const model = ctx.params.model;
  const record = ctx.store.list('model').find((rec: any) => rec.appKey === appKey && rec.name === model);
  if (!record) throw new PlatformError(404, `数据模型不存在: ${appKey}/${model}`);
  return { model: record, rows: ctx.db.rows(appKey, model) };
};
