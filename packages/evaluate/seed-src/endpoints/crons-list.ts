export default (ctx: any) => ({
  jobs: ctx.store.list('cron').map((rec: any) => ({
    id: rec.id,
    name: rec.name,
    schedule: String(rec.config?.schedule ?? ''),
    enabled: rec.config?.enabled !== false,
    running: false,
  })),
});
