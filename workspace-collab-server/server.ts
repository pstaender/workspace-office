// Workspace Office's collaboration server: shares documents between the apps of the suite.
//
// The server does not understand documents. It keeps, per shared document, a snapshot (the
// document's own file, ODT for Writer) taken at some version and the log of changes made after
// it, and it orders those changes: a client sends its changes together with the version they were
// made on, and they are accepted only when that is the latest version (otherwise the client
// first receives the changes it missed, rebases its own on them and sends again). This is the
// central authority of ProseMirror's collaboration model; everything document specific (what a
// change is, how one is rebased) is the client's.
//
// Transport is plain HTTP: changes and presence go up as POST requests, and come down as one
// Server-Sent Events stream per client (GET .../events), which browsers reconnect by themselves,
// resuming after the last event they saw (Last-Event-ID is the version).
//
// Access: whoever shares a document gets an owner token, whoever joins it (with its password, when
// it has one) an editor token; every request about the document carries it (Authorization: Bearer,
// or ?token= where a browser cannot send headers: the event stream, the download link). With
// `requireLogin`, only users with an account (users.json, added with `node main.ts add-user`) can
// share documents; they log in with their email and password for a session token.
//
// No dependencies: node:http, node:fs and node:crypto. Runs on Node 24 (which runs TypeScript
// directly) and Bun.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

export interface CollabServerOptions {
  /** Where documents are stored, one directory per document. */
  dir: string;
  /** The Access-Control-Allow-Origin of every response ('*' by default). */
  corsOrigin?: string;
  /**
   * Where the suite is served (`https://office.example/`): a browser opening a document's URL is
   * sent to the document's app there (`<appUrl><app>/?openSharedUrl=<document URL>`).
   */
  appUrl?: string;
  /** The largest request body accepted, in bytes (64 MiB by default). */
  maxBody?: number;
  /** The interval of the keep-alive comments on event streams, in ms. */
  heartbeat?: number;
  /** Changes kept in the log before an uploaded snapshot (for clients resuming after it). */
  keepBehindSnapshot?: number;
  /** Only users with an account (`users.json` in `dir`) can share documents. */
  requireLogin?: boolean;
  /** How long a login lasts, in days (30 by default). */
  sessionDays?: number;
  /**
   * What the log shows (-v, -vv, -vvv of main.ts): 0 nothing but errors; 1 what happens (sharing,
   * joining, logins, connections, stopping); 2 also who (user names, emails, clients), sizes and
   * the kinds of changes; 3 also client addresses, the content of changes and presence, and every
   * request. Passwords and tokens are never logged.
   */
  verbose?: number;
  /** Where log lines go (console.log by default). */
  log?: (line: string) => void;
}

/** A change as the log keeps it; `change` is the app's own JSON. */
interface Entry { v: number; client: string; time: number; change: unknown }
type Role = 'owner' | 'editor';
interface Meta {
  id: string; app: string; name: string; mime: string; created: number; snapshotVersion: number;
  /** Who shared it, when the server has accounts. */
  createdBy?: string;
  /** The hash of the document's password (hashPassword), if it has one. */
  password?: string;
  /** The access tokens given out, by their SHA-256 (the tokens themselves are not kept). */
  tokens?: Record<string, { role: Role; created: number }>;
}
interface Presence { client: string; name: string; color: string; data?: unknown; time: number }

interface Doc {
  meta: Meta;
  /** The document's latest version: the number of changes made since it was shared. */
  version: number;
  /** The changes after `logStart` (entries[i].v === logStart + i + 1). */
  entries: Entry[];
  logStart: number;
  streams: Set<Stream>;
  presence: Map<string, Presence>;
  /** The names clients gave in their presence, for the log. */
  names: Map<string, string>;
  /** File writes of this document, one after another. */
  writes: Promise<unknown>;
  idleSince: number;
}

interface Stream { res: ServerResponse; client: string }

const ID = /^[a-z0-9]{8,64}$/;
const newId = () => [...randomBytes(12)].map((b) => (b % 36).toString(36)).join('');
const newToken = () => randomBytes(24).toString('base64url');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** A size for the log. */
const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
/** What changes carry, for the log: their non-empty members (a Writer change: steps, state, graphics, reset). */
function kinds(changes: unknown[]): string {
  const k = new Set<string>();
  for (const c of changes) {
    if (!c || typeof c !== 'object') { k.add(typeof c); continue; }
    for (const [key, v] of Object.entries(c)) {
      if (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : v) k.add(key);
    }
  }
  return [...k].join('+') || 'empty';
}

const scryptAsync = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password.normalize('NFC'), salt, 32, (e, key) => (e ? reject(e) : resolve(key)));
});
/** A password as it is stored: `scrypt$<salt>$<key>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scryptAsync(password, salt)).toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scryptAsync(password, Buffer.from(salt, 'base64'));
  return got.length === want.length && timingSafeEqual(got, want);
}

type Users = Record<string, { password: string; created: number }>;
const usersFile = (dir: string) => join(dir, 'users.json');
async function readUsers(dir: string): Promise<Users> {
  try { return JSON.parse(await readFile(usersFile(dir), 'utf8')) as Users; } catch { return {}; }
}
/** Adds an account (or sets its password): `node main.ts add-user <email>`. */
export async function addUser(dir: string, email: string, password: string): Promise<void> {
  email = email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Invalid email address');
  if (password.length < 8) throw new Error('The password must have at least 8 characters');
  const users = await readUsers(dir);
  users[email] = { password: await hashPassword(password), created: users[email]?.created ?? Date.now() };
  await mkdir(dir, { recursive: true });
  await writeFile(usersFile(dir), JSON.stringify(users, null, 1), { mode: 0o600 });
}
/** Removes an account: `node main.ts remove-user <email>`. Its sessions end on the server's next start. */
export async function removeUser(dir: string, email: string): Promise<boolean> {
  const users = await readUsers(dir);
  if (!users[email.trim().toLowerCase()]) return false;
  delete users[email.trim().toLowerCase()];
  await writeFile(usersFile(dir), JSON.stringify(users, null, 1), { mode: 0o600 });
  return true;
}

/** Fails a request with a status and message. */
class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function createCollabServer(o: CollabServerOptions): Server {
  const cors = o.corsOrigin ?? '*';
  const maxBody = o.maxBody ?? 64 * 1024 * 1024;
  const keepBehind = o.keepBehindSnapshot ?? 200;
  const docs = new Map<string, Promise<Doc>>();
  const sessionMs = (o.sessionDays ?? 30) * 86_400_000;

  const docDir = (id: string) => join(o.dir, id);

  // --- the log ---

  const verbose = o.verbose ?? 0;
  const out = o.log ?? ((line: string) => console.log(line));
  /**
   * A line of the log from `level` up; `more` is added from -vv on, `all` (and the client's
   * address) at -vvv.
   */
  function log(level: number, req: IncomingMessage | null, text: string, more?: () => string, all?: () => string): void {
    if (verbose < level) return;
    let line = `${new Date().toISOString()} ${text}`;
    if (verbose >= 2 && more) line += ` · ${more()}`;
    if (verbose >= 3) {
      if (req) line += ` · from ${addressOf(req)}`;
      if (all) line += ` · ${all()}`;
    }
    out(line);
  }
  /** A client of a document as the log names it: its name (from its presence) and id. */
  const who = (d: Doc, client: string) => (d.names.get(client) ? `${JSON.stringify(d.names.get(client))} (client ${client})` : `client ${client}`);
  /** A document's address with its token hidden. */
  const masked = (path: string) => path.replace(/([?&]token=)[^&]*/, '$1…');

  // --- accounts and access ---

  /** Login sessions, by the SHA-256 of their token (kept in sessions.json across restarts). */
  let sessions: Map<string, { email: string; expires: number }> | null = null;
  const sessionsFile = join(o.dir, 'sessions.json');
  async function loadSessions() {
    if (sessions) return sessions;
    let saved: Record<string, { email: string; expires: number }> = {};
    try { saved = JSON.parse(await readFile(sessionsFile, 'utf8')) as typeof saved; } catch { /* none yet */ }
    const users = await readUsers(o.dir);
    // Sessions of removed accounts end here.
    sessions = new Map(Object.entries(saved).filter(([, s]) => s.expires > Date.now() && users[s.email]));
    return sessions;
  }
  let sessionWrites: Promise<unknown> = Promise.resolve();
  function saveSessions(): Promise<unknown> {
    const data = JSON.stringify(Object.fromEntries(sessions ?? []));
    const f = async () => { await mkdir(o.dir, { recursive: true }); await writeFile(sessionsFile, data, { mode: 0o600 }); };
    sessionWrites = sessionWrites.then(f, f);
    return sessionWrites;
  }

  /** A hash to check the password of unknown accounts against. */
  const nobody = hashPassword(newToken());

  /** Failed password attempts, by client address and what was tried: guessing is slowed down. */
  const failures = new Map<string, { n: number; since: number }>();
  const FAILURE_WINDOW = 15 * 60_000, MAX_FAILURES = 10;
  function addressOf(req: IncomingMessage): string {
    return (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
  }
  function checkAttempts(key: string): void {
    const f = failures.get(key);
    if (f && Date.now() - f.since > FAILURE_WINDOW) failures.delete(key);
    else if (f && f.n >= MAX_FAILURES) throw new HttpError(429, 'Too many wrong passwords: try again later');
  }
  function failed(key: string): void {
    const f = failures.get(key);
    if (f) f.n++; else failures.set(key, { n: 1, since: Date.now() });
  }

  function tokenOf(req: IncomingMessage, url: URL): string {
    const h = req.headers.authorization;
    if (h?.startsWith('Bearer ')) return h.slice(7).trim();
    return url.searchParams.get('token') ?? '';
  }

  /** The account of a request's login token, or null. */
  async function userOf(req: IncomingMessage, url: URL): Promise<{ email: string; hash: string } | null> {
    const token = tokenOf(req, url);
    if (!token) return null;
    const hash = sha256(token);
    const s = (await loadSessions()).get(hash);
    if (!s || s.expires <= Date.now()) return null;
    return { email: s.email, hash };
  }

  /** The role a request's token gives on a document, or null. */
  function roleOf(req: IncomingMessage, url: URL, d: Doc): Role | null {
    const token = tokenOf(req, url);
    return token ? d.meta.tokens?.[sha256(token)]?.role ?? null : null;
  }
  /** The document still has its owner: only they can stop sharing it. */
  const owned = (d: Doc) => Object.values(d.meta.tokens ?? {}).some((t) => t.role === 'owner');

  function writeMeta(d: Doc): Promise<unknown> {
    const meta = d.meta;
    return write(d, () => writeFile(join(docDir(meta.id), 'meta.json'), JSON.stringify(meta)));
  }

  /** A new token for the document. */
  async function grant(d: Doc, role: Role): Promise<string> {
    const token = newToken();
    d.meta = { ...d.meta, tokens: { ...d.meta.tokens, [sha256(token)]: { role, created: Date.now() } } };
    await writeMeta(d);
    return token;
  }

  async function loadDoc(id: string): Promise<Doc> {
    if (!ID.test(id)) throw new HttpError(404, 'No such document');
    let p = docs.get(id);
    if (!p) {
      p = (async () => {
        const dir = docDir(id);
        if (!existsSync(join(dir, 'meta.json'))) throw new HttpError(404, 'No such document');
        const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')) as Meta;
        const entries: Entry[] = [];
        if (existsSync(join(dir, 'log.jsonl'))) {
          for (const line of (await readFile(join(dir, 'log.jsonl'), 'utf8')).split('\n')) {
            if (!line) continue;
            try { entries.push(JSON.parse(line) as Entry); } catch { break; } // a torn last line
          }
        }
        // The log may begin before the snapshot: it keeps some changes behind it for resuming clients.
        const logStart = entries.length ? entries[0]!.v - 1 : meta.snapshotVersion;
        const version = logStart + entries.length;
        return { meta, version, entries, logStart, streams: new Set(), presence: new Map(), names: new Map(), writes: Promise.resolve(), idleSince: Date.now() };
      })();
      docs.set(id, p);
      p.catch(() => docs.delete(id));
    }
    return p;
  }

  /** Queues a write of the document's files, after those before it. */
  function write(d: Doc, f: () => Promise<unknown>): Promise<unknown> {
    d.writes = d.writes.then(f, f);
    return d.writes;
  }

  function send(s: Stream, event: string, data: unknown, id?: number): void {
    s.res.write(`${id !== undefined ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  function broadcast(d: Doc, event: string, data: unknown, id?: number): void {
    for (const s of d.streams) send(s, event, data, id);
  }

  async function readBody(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > maxBody) throw new HttpError(413, 'Request too large');
      chunks.push(c as Buffer);
    }
    return Buffer.concat(chunks);
  }
  async function readJson<T>(req: IncomingMessage): Promise<T> {
    try { return JSON.parse((await readBody(req)).toString('utf8')) as T; } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, 'Invalid JSON');
    }
  }

  function json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  /** The document's URL as clients reach it (behind a proxy, from its forwarded headers). */
  function docUrl(req: IncomingMessage, id: string): string {
    const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http');
    const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? 'localhost';
    const prefix = (req.headers['x-forwarded-prefix'] as string | undefined)?.replace(/\/$/, '') ?? '';
    return `${proto}://${host}${prefix}/doc/${id}`;
  }

  function info(d: Doc) {
    return {
      id: d.meta.id, app: d.meta.app, name: d.meta.name, mime: d.meta.mime, created: d.meta.created,
      version: d.version, snapshotVersion: d.meta.snapshotVersion, protected: !!d.meta.password, owned: owned(d),
      clients: [...d.presence.values()].map(({ client, name, color }) => ({ client, name, color })),
    };
  }

  // POST /doc?app=writer&name=…: shares a document; the body is its file.
  // X-Share-Password: the document's password (none: everyone with its URL can join). With
  // requireLogin, the request carries a login token. The answer's token is the owner's.
  async function create(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const user = await userOf(req, url);
    if (o.requireLogin && !user) { log(1, req, 'share refused: not logged in'); json(res, 401, { error: 'Log in to share documents', login: true }); return; }
    const app = url.searchParams.get('app') ?? '';
    if (!/^[a-z]{1,32}$/.test(app)) throw new HttpError(400, 'Missing or invalid app');
    const password = decodeURIComponent(String(req.headers['x-share-password'] ?? ''));
    if (password.length > 200) throw new HttpError(400, 'The password is too long');
    const body = await readBody(req);
    if (!body.length) throw new HttpError(400, 'Missing document');
    const id = newId();
    const token = newToken();
    const meta: Meta = {
      id, app, name: (url.searchParams.get('name') ?? 'Untitled').slice(0, 200),
      mime: (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0]!, created: Date.now(), snapshotVersion: 0,
      ...(user ? { createdBy: user.email } : {}),
      ...(password ? { password: await hashPassword(password) } : {}),
      tokens: { [sha256(token)]: { role: 'owner', created: Date.now() } },
    };
    const dir = docDir(id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'snapshot.bin'), body);
    await writeFile(join(dir, 'meta.json'), JSON.stringify(meta));
    log(1, req, `doc ${id} shared (${app}${password ? ', with a password' : ''})`,
      () => `by ${user?.email ?? 'anonymous'} · ${JSON.stringify(meta.name)} · ${bytes(body.length)} ${meta.mime}`);
    json(res, 201, { id, url: docUrl(req, id), version: 0, token, role: 'owner', owned: true });
  }

  // POST /login {email, password}: a login token.
  async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson<{ email?: string; password?: string }>(req);
    const email = String(body.email ?? '').trim().toLowerCase();
    const key = `${addressOf(req)}|login`;
    checkAttempts(key);
    const user = (await readUsers(o.dir))[email];
    // Unknown accounts take as long as wrong passwords.
    const ok = await verifyPassword(String(body.password ?? ''), user?.password ?? await nobody);
    if (!user || !ok) { failed(key); log(1, req, 'login failed', () => `${email}${user ? ': wrong password' : ': no such account'}`); json(res, 401, { error: 'Wrong email or password', login: true }); return; }
    const token = newToken(), expires = Date.now() + sessionMs;
    (await loadSessions()).set(sha256(token), { email, expires });
    await saveSessions();
    log(1, req, 'login', () => email);
    json(res, 200, { token, email, expires });
  }

  // POST /doc/:id/join {password}: an editor token, given the document's password if it has one.
  async function joinDoc(req: IncomingMessage, res: ServerResponse, d: Doc): Promise<void> {
    const { password } = await readJson<{ password?: string }>(req);
    if (d.meta.password) {
      const key = `${addressOf(req)}|${d.meta.id}`;
      checkAttempts(key);
      if (!password || !(await verifyPassword(String(password), d.meta.password))) {
        failed(key);
        log(1, req, `doc ${d.meta.id}: join refused (${password ? 'wrong password' : 'no password'})`);
        json(res, 401, { error: password ? 'Wrong password' : 'This document is protected with a password', password: true });
        return;
      }
    }
    const token = await grant(d, 'editor');
    log(1, req, `doc ${d.meta.id}: joined${d.meta.password ? ' with the password' : ''}`, () => `${Object.keys(d.meta.tokens ?? {}).length} tokens given out`);
    json(res, 200, { token, role: 'editor', owned: owned(d) });
  }

  // POST /doc/:id/leave: the token is given back. When the owner leaves, the others can stop sharing.
  async function leave(req: IncomingMessage, res: ServerResponse, d: Doc, url: URL): Promise<void> {
    const hash = sha256(tokenOf(req, url));
    const role = d.meta.tokens?.[hash]?.role;
    const tokens = { ...d.meta.tokens };
    delete tokens[hash];
    d.meta = { ...d.meta, tokens };
    await writeMeta(d);
    if (role === 'owner' && !owned(d)) broadcast(d, 'meta', { name: d.meta.name, owned: false });
    log(1, req, `doc ${d.meta.id}: ${role ?? 'unknown token'} left${role === 'owner' ? ' (anyone may stop sharing now)' : ''}`);
    res.writeHead(204).end();
  }

  // DELETE /doc/:id: stops sharing (the owner, or anyone once the owner has left): the document is
  // deleted, and everyone who has it open is told.
  async function stop(req: IncomingMessage, res: ServerResponse, d: Doc, role: Role): Promise<void> {
    if (role !== 'owner' && owned(d)) { log(1, req, `doc ${d.meta.id}: stop refused (editor while the owner is in)`); throw new HttpError(403, 'Only the one who shared the document can stop sharing it'); }
    log(1, req, `doc ${d.meta.id}: sharing stopped by the ${role}, document deleted`, () => `${d.streams.size} streams closed · ${JSON.stringify(d.meta.name)} at version ${d.version}`);
    docs.delete(d.meta.id);
    broadcast(d, 'closed', {});
    for (const s of d.streams) s.res.end();
    d.streams.clear();
    await d.writes.catch(() => {});
    await rm(docDir(d.meta.id), { recursive: true, force: true });
    res.writeHead(204).end();
  }

  // GET /doc/:id/events?since=N&client=…: the event stream.
  function events(req: IncomingMessage, res: ServerResponse, d: Doc, url: URL): void {
    const client = url.searchParams.get('client') ?? '';
    if (!client) throw new HttpError(400, 'Missing client');
    const last = req.headers['last-event-id'];
    const since = Number(last ?? url.searchParams.get('since') ?? d.version);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const s: Stream = { res, client };
    const resetting = !Number.isInteger(since) || since < d.logStart || since > d.version;
    log(1, req, `doc ${d.meta.id}: connected${last ? ' again' : ''}`, () => `${who(d, client)} · since version ${since} of ${d.version}${resetting ? ', too far behind: reloads' : ''} · ${d.streams.size + 1} streams`);
    if (resetting) {
      // The changes since then are no longer kept (or never were): the client loads the snapshot again.
      send(s, 'reset', { version: d.version, snapshotVersion: d.meta.snapshotVersion });
    } else {
      for (const e of d.entries.slice(since - d.logStart)) send(s, 'change', e, e.v);
    }
    d.streams.add(s);
    for (const p of d.presence.values()) send(s, 'presence', p);
    send(s, 'ready', { version: d.version });
    req.on('close', () => {
      d.streams.delete(s);
      if (docs.has(d.meta.id)) log(1, req, `doc ${d.meta.id}: disconnected`, () => `${who(d, client)} · ${d.streams.size} streams`);
      if (![...d.streams].some((x) => x.client === client) && d.presence.delete(client)) broadcast(d, 'leave', { client });
      if (!d.streams.size) d.idleSince = Date.now();
    });
  }

  // POST /doc/:id/changes {client, base, changes}: appends the changes when base is the latest version.
  async function changes(req: IncomingMessage, res: ServerResponse, d: Doc): Promise<void> {
    const body = await readJson<{ client?: string; base?: number; changes?: unknown[] }>(req);
    if (!body.client || !Array.isArray(body.changes) || typeof body.base !== 'number') throw new HttpError(400, 'Expected {client, base, changes}');
    // Node runs one request's code at a time: nothing comes between this check and the append.
    if (body.base !== d.version) {
      log(2, req, `doc ${d.meta.id}: changes refused, made on version ${body.base} of ${d.version}`, () => who(d, body.client!));
      json(res, 409, { version: d.version });
      return;
    }
    const time = Date.now();
    const added = body.changes.map((change) => ({ v: ++d.version, client: body.client!, time, change }));
    d.entries.push(...added);
    for (const e of added) broadcast(d, 'change', e, e.v);
    const lines = added.map((e) => JSON.stringify(e) + '\n').join('');
    await write(d, () => appendFile(join(docDir(d.meta.id), 'log.jsonl'), lines));
    log(2, req, `doc ${d.meta.id}: ${added.length} change${added.length === 1 ? '' : 's'} → version ${d.version}`,
      () => `${who(d, body.client!)} · ${bytes(Buffer.byteLength(lines))} · ${kinds(body.changes!)}`,
      () => JSON.stringify(body.changes));
    json(res, 200, { version: d.version });
  }

  // PUT /doc/:id/snapshot?version=N: the document as it is at version N (from a client), so
  // that joining needs fewer changes and the download is current.
  async function putSnapshot(req: IncomingMessage, res: ServerResponse, d: Doc, url: URL): Promise<void> {
    const version = Number(url.searchParams.get('version'));
    const body = await readBody(req);
    if (!Number.isInteger(version) || version > d.version || !body.length) throw new HttpError(400, 'Invalid snapshot');
    if (version <= d.meta.snapshotVersion) { json(res, 200, { snapshotVersion: d.meta.snapshotVersion }); return; }
    const dir = docDir(d.meta.id);
    d.meta = { ...d.meta, snapshotVersion: version };
    // Keep some changes behind the snapshot, so that clients a little behind can still resume.
    const drop = Math.max(0, version - keepBehind - d.logStart);
    d.entries = d.entries.slice(drop);
    d.logStart += drop;
    const entries = d.entries, meta = d.meta;
    await write(d, async () => {
      // Written aside and renamed: a crash leaves the old file or the new one, never half of one.
      await writeFile(join(dir, `snapshot.${version}.tmp`), body);
      await rename(join(dir, `snapshot.${version}.tmp`), join(dir, 'snapshot.bin'));
      await writeFile(join(dir, 'meta.json'), JSON.stringify(meta));
      await writeFile(join(dir, `log.${version}.tmp`), entries.map((e) => JSON.stringify(e) + '\n').join(''));
      await rename(join(dir, `log.${version}.tmp`), join(dir, 'log.jsonl'));
    });
    log(2, req, `doc ${d.meta.id}: snapshot at version ${version}`, () => `${bytes(body.length)} ${d.meta.mime} · ${entries.length} changes kept in the log`);
    json(res, 200, { snapshotVersion: version });
  }

  async function getSnapshot(req: IncomingMessage, res: ServerResponse, d: Doc, download: boolean): Promise<void> {
    await d.writes;
    const file = await readFile(join(docDir(d.meta.id), 'snapshot.bin'));
    log(download ? 1 : 2, req, `doc ${d.meta.id}: ${download ? 'downloaded' : 'snapshot loaded'} (version ${d.meta.snapshotVersion})`, () => `${bytes(file.length)} ${d.meta.mime}`);
    const ext = ({ writer: 'odt', calc: 'ods', impress: 'odp' } as Record<string, string>)[d.meta.app] ?? 'bin';
    res.writeHead(200, {
      'Content-Type': d.meta.mime, 'Content-Length': file.length, 'Cache-Control': 'no-store',
      'X-Collab-Version': String(d.meta.snapshotVersion),
      ...(download ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${d.meta.name}.${ext}`)}` } : {}),
    });
    res.end(file);
  }

  // POST /doc/:id/presence {client, name, color, data}: where a client is (its cursor), to the others.
  async function presence(req: IncomingMessage, res: ServerResponse, d: Doc): Promise<void> {
    const p = await readJson<Partial<Presence>>(req);
    if (!p.client) throw new HttpError(400, 'Missing client');
    const entry: Presence = { client: p.client, name: String(p.name ?? '').slice(0, 100), color: String(p.color ?? '').slice(0, 32), data: p.data, time: Date.now() };
    // Only clients with an open stream are present.
    if ([...d.streams].some((s) => s.client === p.client)) {
      const before = d.names.get(p.client);
      d.names.set(p.client, entry.name);
      if (before !== entry.name) log(2, req, `doc ${d.meta.id}: ${before === undefined ? 'a user is present' : 'a user renamed themselves'}`, () => who(d, p.client!));
      log(3, req, `doc ${d.meta.id}: presence`, () => who(d, p.client!), () => JSON.stringify(entry.data));
      d.presence.set(p.client, entry);
      broadcast(d, 'presence', entry);
    }
    res.writeHead(204).end();
  }

  // PATCH /doc/:id {name}: renames the shared document.
  async function rename_(req: IncomingMessage, res: ServerResponse, d: Doc): Promise<void> {
    const { name } = await readJson<{ name?: string }>(req);
    if (!name?.trim()) throw new HttpError(400, 'Missing name');
    d.meta = { ...d.meta, name: name.trim().slice(0, 200) };
    await writeMeta(d);
    broadcast(d, 'meta', { name: d.meta.name, owned: owned(d) });
    log(1, req, `doc ${d.meta.id}: renamed`, () => JSON.stringify(d.meta.name));
    json(res, 200, info(d));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (verbose >= 3) {
      const started = Date.now();
      res.on('finish', () => log(3, req, `${req.method} ${masked(req.url ?? '/')} → ${res.statusCode} in ${Date.now() - started} ms`,
        () => `${bytes(Number(req.headers['content-length'] ?? 0))} in${req.headers['content-type'] ? ` (${req.headers['content-type']})` : ''}${req.headers.authorization || /[?&]token=/.test(req.url ?? '') ? ' · with a token' : ''}`,
        () => `user agent ${JSON.stringify(req.headers['user-agent'] ?? '')}`));
    }
    res.setHeader('Access-Control-Allow-Origin', cors);
    res.setHeader('Access-Control-Expose-Headers', 'X-Collab-Version');
    if (cors !== '*') res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID, Authorization, X-Share-Password', 'Access-Control-Max-Age': '86400' });
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    const route0 = `${req.method} ${parts.join('/')}`;
    switch (route0) {
      case 'GET ': json(res, 200, { server: 'workspace-collab-server', loginRequired: !!o.requireLogin }); return;
      case 'POST login': return login(req, res);
      case 'POST logout': {
        const user = await userOf(req, url);
        if (user) { sessions!.delete(user.hash); await saveSessions(); log(1, req, 'logout', () => user.email); }
        res.writeHead(204).end();
        return;
      }
      case 'GET me': {
        const user = await userOf(req, url);
        if (!user) { json(res, 401, { error: 'Not logged in', login: true }); return; }
        json(res, 200, { email: user.email });
        return;
      }
    }
    if (parts[0] !== 'doc') throw new HttpError(404, 'Not found');
    if (parts.length === 1) {
      if (req.method === 'POST') return create(req, res, url);
      throw new HttpError(405, 'Method not allowed');
    }
    const d = await loadDoc(parts[1]!);
    const route = `${req.method} ${parts.slice(2).join('/')}`;
    const role = roleOf(req, url, d);
    if (route === 'GET ') {
      // A browser opening the document's URL goes to its app.
      if (o.appUrl && (req.headers.accept ?? '').includes('text/html')) {
        res.writeHead(302, { Location: `${o.appUrl.replace(/\/?$/, '/')}${d.meta.app}/?openSharedUrl=${encodeURIComponent(docUrl(req, d.meta.id))}` }).end();
        return;
      }
      // Without access, only what joining needs.
      json(res, 200, role ? { ...info(d), role } : { id: d.meta.id, app: d.meta.app, protected: !!d.meta.password });
      return;
    }
    if (route === 'POST join') return joinDoc(req, res, d);
    if (!role) { json(res, 401, { error: 'Join the document first', password: !!d.meta.password }); return; }
    switch (route) {
      case 'PATCH ': return rename_(req, res, d);
      case 'DELETE ': return stop(req, res, d, role);
      case 'POST leave': return leave(req, res, d, url);
      case 'GET events': return events(req, res, d, url);
      case 'POST changes': return changes(req, res, d);
      case 'GET snapshot': return getSnapshot(req, res, d, false);
      case 'GET download': return getSnapshot(req, res, d, true);
      case 'PUT snapshot': return putSnapshot(req, res, d, url);
      case 'POST presence': return presence(req, res, d);
      default: throw new HttpError(404, 'Not found');
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      else log(status === 429 || status === 403 ? 1 : 2, req, `${req.method} ${masked(req.url ?? '/')} refused: ${status} ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) json(res, status, { error: e instanceof Error ? e.message : String(e) });
      else res.end();
    });
  });

  // Keep-alive comments hold proxies' idle connections open; documents nobody has open for a while
  // are dropped from memory (their files stay).
  const timer = setInterval(() => {
    for (const [id, p] of docs) {
      void p.then((d) => {
        for (const s of d.streams) s.res.write(': ping\n\n');
        if (!d.streams.size && Date.now() - d.idleSince > 10 * 60_000) docs.delete(id);
      }, () => {});
    }
  }, o.heartbeat ?? 25_000);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}
