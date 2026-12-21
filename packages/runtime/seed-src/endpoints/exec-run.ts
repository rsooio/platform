import { PlatformError } from 'platform/server/types.ts';

export default async (ctx: any) => {
  const payload = ctx.body;
  if (!payload || typeof payload !== 'object') throw new PlatformError(400, '请求体格式错误');
  let appKey = typeof payload.appKey === 'string' ? payload.appKey.trim() : '';
  if (!appKey && typeof payload.recordId === 'string' && payload.recordId) {
    appKey = ctx.store.get(payload.recordId)?.appKey ?? '';
  }
  if (!appKey) throw new PlatformError(400, '缺少 appKey');
  ctx.getAppRecord(appKey);
  payload.appKey = appKey;
  const result = await ctx.hub.rpc(appKey, 'backend', 'exec', payload);
  return result ?? { ok: false, error: '运行时未返回结果', durationMs: 0 };
};
