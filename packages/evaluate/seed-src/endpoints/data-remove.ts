export default (ctx: any) => {
  const removed = ctx.store.remove(ctx.params.id);
  if (removed.type === 'model') ctx.db.drop(removed.appKey || '', removed.name);
  return { ok: true };
};
