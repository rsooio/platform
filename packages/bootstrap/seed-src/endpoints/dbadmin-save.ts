import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const appKey = ctx.params.appKey;
  const model = ctx.params.model;
  const payload = ctx.body;
  if (!payload || typeof payload !== 'object') throw new PlatformError(400, '请求体格式错误');
  if (typeof payload.id === 'string' && payload.id) {
    return { row: ctx.db.update(appKey, model, payload.id, payload) };
  }
  return { row: ctx.db.create(appKey, model, payload) };
};
