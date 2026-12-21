import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const collection = ctx.db.collection(ctx.params.appKey, ctx.params.model);
  const row = collection.get(ctx.params.id);
  if (!row) throw new PlatformError(404, '记录不存在');
  return { row };
};
