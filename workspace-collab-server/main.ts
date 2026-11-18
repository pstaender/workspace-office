// Starts the collaboration server: `node main.ts` (Node 24) or `bun main.ts`.
//   PORT           the port (8787)
//   HOST           the interface (all of them)
//   DATA_DIR       where documents and accounts are stored (./data)
//   CORS_ORIGIN    the origin the suite is served from ('*': any)
//   APP_URL        where the suite is served, for document URLs opened in a browser (optional)
//   REQUIRE_LOGIN  1: only users with an account can share documents
//   VERBOSE        1 to 3, as -v to -vvv
//
// Options:
//   -v    log what happens: sharing, joining, logins and logouts, connections, leaving, stopping
//   -vv   also who (names, emails, clients), sizes and the kinds of changes and files
//   -vvv  also client addresses, the content of changes and presence, and every request
//         (passwords and tokens are never logged)
//
// Accounts (for REQUIRE_LOGIN):
//   node main.ts add-user <email>      adds an account or sets its password (asked for, or $PASSWORD)
//   node main.ts remove-user <email>
//   node main.ts list-users
import { createInterface } from 'node:readline/promises';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { addUser, createCollabServer, removeUser } from './server.ts';

const dir = process.env.DATA_DIR ?? new URL('./data', import.meta.url).pathname;
const args = process.argv.slice(2);
/** -v, -vv, -vvv (or -v -v, --verbose): the log's verbosity. */
let verbose = Number(process.env.VERBOSE ?? 0) || 0;
for (const a of args) {
  if (/^-v+$/.test(a)) verbose += a.length - 1;
  else if (a === '--verbose') verbose++;
}
verbose = Math.min(verbose, 3);
const [command, email] = args.filter((a) => !a.startsWith('-'));

async function askPassword(): Promise<string> {
  if (process.env.PASSWORD) return process.env.PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Not echoed: the line is written over as it is typed.
  const write = (rl as unknown as { _writeToOutput?: (s: string) => void });
  const p = rl.question('Password: ');
  write._writeToOutput = (s: string) => { if (s.includes('Password: ')) process.stdout.write(s); };
  const password = await p;
  process.stdout.write('\n');
  rl.close();
  return password;
}

if (command === 'add-user' || command === 'remove-user' || command === 'list-users') {
  try {
    if (command === 'list-users') {
      let users: Record<string, unknown> = {};
      try { users = JSON.parse(await readFile(join(dir, 'users.json'), 'utf8')) as typeof users; } catch { /* none */ }
      for (const u of Object.keys(users)) console.log(u);
    } else if (!email) {
      throw new Error(`Usage: node main.ts ${command} <email>`);
    } else if (command === 'add-user') {
      await addUser(dir, email, await askPassword());
      console.log(`${email} can log in.`);
    } else {
      console.log((await removeUser(dir, email)) ? `${email} removed.` : `No account ${email}.`);
    }
    process.exit(0);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST;
const requireLogin = /^(1|true|yes)$/i.test(process.env.REQUIRE_LOGIN ?? '');

const server = createCollabServer({ dir, corsOrigin: process.env.CORS_ORIGIN, appUrl: process.env.APP_URL, requireLogin, verbose });
server.listen(port, host, () => console.log(`Workspace Office collaboration server on http://${host ?? 'localhost'}:${port}/ (documents in ${dir}${requireLogin ? '; sharing needs an account' : ''}${verbose ? `; log level ${verbose}` : ''})`));

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { server.close(); server.closeAllConnections(); process.exit(0); });
