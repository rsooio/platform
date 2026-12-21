export default (ctx: any) => {
  const payload = ctx.body ?? {};
  const snapshot = ctx.snapshots.renameSnapshot(ctx.params.id, String(payload.name ?? ''));
  ctx.hub.broadcastPackage();
  ctx.broadcastEvents();
  return { snapshot };
};
