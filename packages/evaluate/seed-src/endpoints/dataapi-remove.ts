import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const removed = ctx.db.remove(ctx.params.appKey, ctx.params.model, ctx.params.id);
  if (!removed) throw new PlatformError(404, '记录不存在');
  return { ok: true };
};
