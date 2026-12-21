export default (ctx: any) => {
  const payload = ctx.body ?? {};
  const snapshot = ctx.snapshots.createSnapshot({
    name: typeof payload.name === 'string' ? payload.name : undefined,
    message: typeof payload.message === 'string' ? payload.message : undefined,
  });
  ctx.hub.broadcastPackage();
  ctx.broadcastEvents();
  return { snapshot };
};
