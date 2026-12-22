import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const name = String(ctx.params['*'] ?? '');
  const record = ctx.store.list('module').find((rec: any) => rec.name === name);
  if (!record) throw new PlatformError(404, `文件不存在: ${name}`);
  return new Response(record.code, {
    status: 200,
    headers: {
      'Content-Type': 'text/typescript; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
};
