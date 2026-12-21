import { PlatformError } from 'platform/server/types.ts';
import { ensureAppScripts } from 'platform/server/scripts.ts';

export default (ctx: any) => {
  const input = ctx.body;
  if (!input || typeof input !== 'object') throw new PlatformError(400, '请求体格式错误');
  const record = ctx.store.save(input);
  if (record.type === 'app') ensureAppScripts(ctx.store);
  return { record };
};
