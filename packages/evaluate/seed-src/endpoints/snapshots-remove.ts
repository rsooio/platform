export default (ctx: any) => {
  const snapshot = ctx.snapshots.removeSnapshot(ctx.params.id);
  ctx.hub.broadcastPackage();
  ctx.broadcastEvents();
  return { ok: true, snapshot };
};
