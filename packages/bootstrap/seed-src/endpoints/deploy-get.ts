export default (ctx: any) => {
  const appRec = ctx.getAppRecord(ctx.params.appKey);
  const appKey = appRec.name;
  const platformUrl = (ctx.query.platformUrl || `http://127.0.0.1:${ctx.port}`).replace(/\/+$/, '');
  const runtimeUrl = (ctx.query.runtimeUrl || 'http://127.0.0.1:4100').replace(/\/+$/, '');
  const runtimeEnv = [
    `PLATFORM_URL=${platformUrl}`,
    `APP_KEY=${appKey}`,
    'HOST=127.0.0.1',
    'PORT=4100',
    `PUBLIC_URL=${runtimeUrl}`,
  ].join('\n');
  const dockerCompose = `services:
  platform:
    image: node:24-alpine
    working_dir: /app
    volumes:
      - .:/app
    command: sh -c "npm install && npm run build && npm start"
    ports:
      - "3000:3000"
    environment:
      HOST: 0.0.0.0
      PORT: "3000"
  runtime-${appKey}:
    image: node:24-alpine
    working_dir: /app
    volumes:
      - .:/app
    command: sh -c "until [ -f data/bootstrap.json ]; do sleep 1; done; npm run start:runtime"
    depends_on:
      - platform
    restart: unless-stopped
    ports:
      - "4100:4100"
    environment:
      PLATFORM_URL: http://platform:3000
      APP_KEY: ${appKey}
      HOST: 0.0.0.0
      PORT: "4100"
      PUBLIC_URL: http://runtime-${appKey}:4100
`;
  return { appKey, config: { runtimeEnv, dockerCompose } };
};
