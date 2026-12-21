export default (ctx: any) => {
  ctx.db.remove(ctx.params.appKey, ctx.params.model, ctx.params.id);
  return { ok: true };
};
