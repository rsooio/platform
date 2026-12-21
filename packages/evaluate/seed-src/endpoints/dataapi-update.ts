import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const payload = ctx.body;
  if (payload !== undefined && (typeof payload !== 'object' || payload === null || Array.isArray(payload))) {
    throw new PlatformError(400, '请求体必须是 JSON 对象');
  }
  return { row: ctx.db.update(ctx.params.appKey, ctx.params.model, ctx.params.id, payload ?? {}) };
};
