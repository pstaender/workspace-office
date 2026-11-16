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
// No dependencies: node:http and node:fs. Runs on Node 24 (which runs TypeScript directly) and Bun.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export interface CollabServerOptions {
  /** Where documents are stored, one directory per document. */
  dir: string;
  /** The Access-Control-Allow-Origin of every response ('*' by default). */
  corsOrigin?: string;
  /**
   * Where the suite is served (`https://office.example/`): a browser opening a document's URL is
   * sent to the document's app there (`<appUrl><app>/?url=<document URL>`).
   */
  appUrl?: string;
  /** The largest request body accepted, in bytes (64 MiB by default). */
  maxBody?: number;
  /** The interval of the keep-alive comments on event streams, in ms. */
  heartbeat?: number;
  /** Changes kept in the log before an uploaded snapshot (for clients resuming after it). */
  keepBehindSnapshot?: number;
}

/** A change as the log keeps it; `change` is the app's own JSON. */
interface Entry { v: number; client: string; time: number; change: unknown }
interface Meta { id: string; app: string; name: string; mime: string; created: number; snapshotVersion: number }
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
  /** File writes of this document, one after another. */
  writes: Promise<unknown>;
  idleSince: number;
}

interface Stream { res: ServerResponse; client: string }

const ID = /^[a-z0-9]{8,64}$/;
const newId = () => [...randomBytes(12)].map((b) => (b % 36).toString(36)).join('');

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

  const docDir = (id: string) => join(o.dir, id);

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
        return { meta, version, entries, logStart, streams: new Set(), presence: new Map(), writes: Promise.resolve(), idleSince: Date.now() };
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
      version: d.version, snapshotVersion: d.meta.snapshotVersion,
      clients: [...d.presence.values()].map(({ client, name, color }) => ({ client, name, color })),
    };
  }

  // POST /doc?app=writer&name=…: shares a document; the body is its file.
  async function create(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const app = url.searchParams.get('app') ?? '';
    if (!/^[a-z]{1,32}$/.test(app)) throw new HttpError(400, 'Missing or invalid app');
    const body = await readBody(req);
    if (!body.length) throw new HttpError(400, 'Missing document');
    const id = newId();
    const meta: Meta = {
      id, app, name: (url.searchParams.get('name') ?? 'Untitled').slice(0, 200),
      mime: (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0]!, created: Date.now(), snapshotVersion: 0,
    };
    const dir = docDir(id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'snapshot.bin'), body);
    await writeFile(join(dir, 'meta.json'), JSON.stringify(meta));
    json(res, 201, { id, url: docUrl(req, id), version: 0 });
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
    if (!Number.isInteger(since) || since < d.logStart || since > d.version) {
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
      if (![...d.streams].some((x) => x.client === client) && d.presence.delete(client)) broadcast(d, 'leave', { client });
      if (!d.streams.size) d.idleSince = Date.now();
    });
  }

  // POST /doc/:id/changes {client, base, changes}: appends the changes when base is the latest version.
  async function changes(req: IncomingMessage, res: ServerResponse, d: Doc): Promise<void> {
    const body = await readJson<{ client?: string; base?: number; changes?: unknown[] }>(req);
    if (!body.client || !Array.isArray(body.changes) || typeof body.base !== 'number') throw new HttpError(400, 'Expected {client, base, changes}');
    // Node runs one request's code at a time: nothing comes between this check and the append.
    if (body.base !== d.version) { json(res, 409, { version: d.version }); return; }
    const time = Date.now();
    const added = body.changes.map((change) => ({ v: ++d.version, client: body.client!, time, change }));
    d.entries.push(...added);
    for (const e of added) broadcast(d, 'change', e, e.v);
    const lines = added.map((e) => JSON.stringify(e) + '\n').join('');
    await write(d, () => appendFile(join(docDir(d.meta.id), 'log.jsonl'), lines));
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
    json(res, 200, { snapshotVersion: version });
  }

  async function getSnapshot(res: ServerResponse, d: Doc, download: boolean): Promise<void> {
    await d.writes;
    const bytes = await readFile(join(docDir(d.meta.id), 'snapshot.bin'));
    const ext = ({ writer: 'odt', calc: 'ods', impress: 'odp' } as Record<string, string>)[d.meta.app] ?? 'bin';
    res.writeHead(200, {
      'Content-Type': d.meta.mime, 'Content-Length': bytes.length, 'Cache-Control': 'no-store',
      'X-Collab-Version': String(d.meta.snapshotVersion),
      ...(download ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${d.meta.name}.${ext}`)}` } : {}),
    });
    res.end(bytes);
  }

  // POST /doc/:id/presence {client, name, color, data}: where a client is (its cursor), to the others.
  async function presence(req: IncomingMessage, res: ServerResponse, d: Doc): Promise<void> {
    const p = await readJson<Partial<Presence>>(req);
    if (!p.client) throw new HttpError(400, 'Missing client');
    const entry: Presence = { client: p.client, name: String(p.name ?? '').slice(0, 100), color: String(p.color ?? '').slice(0, 32), data: p.data, time: Date.now() };
    // Only clients with an open stream are present.
    if ([...d.streams].some((s) => s.client === p.client)) {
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
    const meta = d.meta;
    await write(d, () => writeFile(join(docDir(d.meta.id), 'meta.json'), JSON.stringify(meta)));
    broadcast(d, 'meta', { name: meta.name });
    json(res, 200, info(d));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', cors);
    res.setHeader('Access-Control-Expose-Headers', 'X-Collab-Version');
    if (cors !== '*') res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID', 'Access-Control-Max-Age': '86400' });
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length === 0 && req.method === 'GET') { json(res, 200, { server: 'workspace-collab-server', documents: docs.size }); return; }
    if (parts[0] !== 'doc') throw new HttpError(404, 'Not found');
    if (parts.length === 1) {
      if (req.method === 'POST') return create(req, res, url);
      throw new HttpError(405, 'Method not allowed');
    }
    const d = await loadDoc(parts[1]!);
    const route = `${req.method} ${parts.slice(2).join('/')}`;
    switch (route) {
      case 'GET ':
        // A browser opening the document's URL goes to its app.
        if (o.appUrl && (req.headers.accept ?? '').includes('text/html')) {
          res.writeHead(302, { Location: `${o.appUrl.replace(/\/?$/, '/')}${d.meta.app}/?url=${encodeURIComponent(docUrl(req, d.meta.id))}` }).end();
          return;
        }
        json(res, 200, info(d));
        return;
      case 'PATCH ': return rename_(req, res, d);
      case 'GET events': return events(req, res, d, url);
      case 'POST changes': return changes(req, res, d);
      case 'GET snapshot': return getSnapshot(res, d, false);
      case 'GET download': return getSnapshot(res, d, true);
      case 'PUT snapshot': return putSnapshot(req, res, d, url);
      case 'POST presence': return presence(req, res, d);
      default: throw new HttpError(404, 'Not found');
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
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
