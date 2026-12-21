export default (ctx: any) => {
  const kind = ctx.query.kind;
  const appKey = ctx.query.appKey;
  return {
    runtimes: ctx.hub.list({
      ...(kind ? { kind } : {}),
      ...(appKey ? { appKey } : {}),
    }),
  };
};
