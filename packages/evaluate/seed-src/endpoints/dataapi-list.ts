export default (ctx: any) => ({ rows: ctx.db.rows(ctx.params.appKey, ctx.params.model) });
