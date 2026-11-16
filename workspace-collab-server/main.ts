// Starts the collaboration server: `node main.ts` (Node 24) or `bun main.ts`.
//   PORT          the port (8787)
//   HOST          the interface (all of them)
//   DATA_DIR      where documents are stored (./data)
//   CORS_ORIGIN   the origin the suite is served from ('*': any)
//   APP_URL       where the suite is served, for document URLs opened in a browser (optional)
import { createCollabServer } from './server.ts';

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST;
const dir = process.env.DATA_DIR ?? new URL('./data', import.meta.url).pathname;

const server = createCollabServer({ dir, corsOrigin: process.env.CORS_ORIGIN, appUrl: process.env.APP_URL });
server.listen(port, host, () => console.log(`Workspace Office collaboration server on http://${host ?? 'localhost'}:${port}/ (documents in ${dir})`));

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { server.close(); server.closeAllConnections(); process.exit(0); });
