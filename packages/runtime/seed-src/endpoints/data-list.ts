export default (ctx: any) => {
  const type = ctx.query.type || undefined;
  return { records: ctx.store.list(type) };
};
