import { PlatformError } from 'platform/server/types.ts';

export default (ctx: any) => {
  const manifest = ctx.snapshots.getWorking().manifest;
  const hash = manifest.apps?.platform?.bootstraps?.[ctx.params.name];
  if (!hash) throw new PlatformError(404, `平台 bootstrap 不存在: ${ctx.params.name}`);
  const code = ctx.snapshots.getCodeObject(hash).code;
  return new Response(code, {
    status: 200,
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
};
