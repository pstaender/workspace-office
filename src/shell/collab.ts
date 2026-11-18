// Shared editing: the client of Workspace Office's collaboration server (workspace-collab-server/).
// Not a port: LibreOffice's own collaboration (Collabora Online) runs the document on a server; here
// every browser keeps the whole document and the server only orders the changes.
//
// The protocol is ProseMirror's central authority: a change is sent with the version it was made
// on and accepted only when that is the server's latest; the server streams every accepted change
// to everyone (Server-Sent Events, the change's version as the event id). A client confirms its own
// changes when they come back in the stream, and rebases the changes it has not had confirmed on
// those of others (the app's `rebase`) before it sends them again.
//
// Access: sharing gives the owner's token, joining (with the document's password, when it has one)
// an editor's; every request carries it. Servers that require a login to share give a login token
// for an email and password first. The tokens are kept in this browser's storage.
//
// This module knows nothing of documents: the app gives a CollabAdapter.
import { suiteKey } from './settings.ts';

/** A change as the server streams it: `change` is the app's own JSON. */
export interface CollabEntry { v: number; client: string; time: number; change: unknown }

/** Another user with the document open, and where they are (the app's presence data). */
export interface CollabPeer { client: string; name: string; color: string; data?: unknown }

/** The shared document as the server describes it (GET <url>). */
export interface CollabInfo {
  id: string; app: string; name: string; mime: string; version: number; snapshotVersion: number;
  clients: { client: string; name: string; color: string }[];
  protected: boolean; owned: boolean; role: CollabRole;
}

/** The owner shared the document; editors joined it. */
export type CollabRole = 'owner' | 'editor';
/** This browser's access to a shared document. */
export interface CollabAccess {
  token: string;
  role: CollabRole;
  /** The owner has not left: only they can stop sharing. */
  owned: boolean;
  /** The document's password, as its owner set it (to show it again). */
  password?: string;
}

/** A request the server refused for want of a login or the document's password. */
export class CollabAuthError extends Error {
  readonly status: number;
  /** A login is needed (to share on this server). */
  readonly login: boolean;
  /** The document's password is needed. */
  readonly password: boolean;
  constructor(status: number, message: string, login = false, password = false) {
    super(message);
    this.status = status; this.login = login; this.password = password;
  }
}

async function failure(r: Response): Promise<Error> {
  const body = (await r.json().catch(() => ({}))) as { error?: string; login?: boolean; password?: boolean };
  const message = body.error ?? r.statusText;
  if (r.status === 401 || r.status === 429) return new CollabAuthError(r.status, message, !!body.login, !!body.password);
  if (r.status === 404) return new Error('The shared document does not exist (any more).');
  return new Error(`${r.status} ${message}`);
}

const bearer = (token: string | undefined): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});
const baseOf = (server: string) => server.trim().replace(/\/+$/, '');

// --- what this browser keeps: logins by server, access by document ---

function readMap<T>(name: string): Record<string, T> {
  try { return JSON.parse(localStorage.getItem(suiteKey(name)) ?? '{}') as Record<string, T>; } catch { return {}; }
}
function writeMap<T>(name: string, key: string, value: T | null): void {
  try {
    const m = readMap<T>(name);
    if (value === null) delete m[key]; else m[key] = value;
    localStorage.setItem(suiteKey(name), JSON.stringify(m));
  } catch { /* storage may be unavailable: the session lasts as long as the page */ }
}
export const storedLogin = (server: string): { email: string; token: string } | null => readMap<{ email: string; token: string }>('collablogins')[baseOf(server)] ?? null;
export const storedAccess = (url: string): CollabAccess | null => readMap<CollabAccess>('collabaccess')[url] ?? null;
export const storeAccess = (url: string, a: CollabAccess | null) => writeMap('collabaccess', url, a);

/** What a server asks of those who share: `loginRequired`. */
export async function serverInfo(server: string): Promise<{ loginRequired: boolean }> {
  const r = await fetch(`${baseOf(server)}/`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw await failure(r);
  return { loginRequired: !!((await r.json()) as { loginRequired?: boolean }).loginRequired };
}

/** Logs in to a server (kept in this browser). */
export async function login(server: string, email: string, password: string): Promise<{ email: string; token: string }> {
  const r = await fetch(`${baseOf(server)}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!r.ok) throw await failure(r);
  const l = (await r.json()) as { email: string; token: string };
  writeMap('collablogins', baseOf(server), { email: l.email, token: l.token });
  return l;
}
export async function logout(server: string): Promise<void> {
  const l = storedLogin(server);
  writeMap('collablogins', baseOf(server), null);
  if (l) await fetch(`${baseOf(server)}/logout`, { method: 'POST', headers: bearer(l.token) }).catch(() => {});
}

/** Characters of generated passwords: uppercase letters and digits, without those easily mistaken (0 O 1 I). */
const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** A generated password for a shared document: six uppercase letters and digits, at least one of each. */
export function newSharePassword(length = 6): string {
  for (;;) {
    const v = crypto.getRandomValues(new Uint32Array(length));
    const p = [...v].map((x) => PASSWORD_CHARS[x % PASSWORD_CHARS.length]).join('');
    if (/\d/.test(p) && /[A-Z]/.test(p)) return p;
  }
}
/** The shortest password a user may give a shared document. */
export const SHARE_PASSWORD_MIN = 6;

/**
 * What a session needs from the app. `C` is the app's local change: applied to the document when
 * it was made, kept until the server confirms it.
 */
export interface CollabAdapter<C> {
  /** A local change as it is sent. */
  encode(c: C): unknown;
  /**
   * Others' changes (in order): apply them to the document, which has the local changes `pending`
   * applied on top of the server's state, and return those changes rebased onto them (a change
   * that conflicts may be left out).
   */
  rebase(remote: CollabEntry[], pending: readonly C[]): C[] | Promise<C[]>;
  /** The server lost the changes this client needs (or it fell too far behind): open the document again. */
  reload(): void;
  /** The document as it is now, in its own format, for the server's snapshot. */
  snapshot(): Promise<Uint8Array>;
  /** The peers or the connection changed. */
  changed(): void;
  /** Sharing was stopped (by someone else): the session has ended. */
  ended(): void;
  /** The shared document was renamed. */
  renamed?(name: string): void;
}

/** The colours of users' cursors and initials, by client. */
const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#c2255c', '#7048e8', '#0c8599', '#e67700', '#5c940d', '#a61e4d', '#364fc7'];
export const colorOf = (client: string): string => {
  let h = 0;
  for (const ch of client) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
};

/** The search parameter of an invitation link: the shared document's URL, opened by the app's page. */
export const SHARED_URL_PARAM = 'openSharedUrl';

/** The document URL of an invitation link (`?openSharedUrl=` of the app's page), or null. */
export function sharedUrlOf(search: string): string | null {
  const url = new URLSearchParams(search).get(SHARED_URL_PARAM);
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href.replace(/\/$/, '') : null;
  } catch { return null; }
}

/** The link that invites others to a shared document: the app's page with `?openSharedUrl=`. */
export function inviteLink(docUrl: string, page = location.href): string {
  const u = new URL(page);
  u.search = '';
  u.hash = '';
  u.searchParams.set(SHARED_URL_PARAM, docUrl);
  return u.href;
}

/**
 * Shares a document: uploads its file (with the login of this browser for the server, if any, and
 * the document's password, if any), returns the shared document's URL and the owner's access.
 */
export async function shareDocument(server: string, app: string, name: string, bytes: Uint8Array, mime: string, password = ''): Promise<{ url: string; access: CollabAccess }> {
  const r = await fetch(`${baseOf(server)}/doc?app=${encodeURIComponent(app)}&name=${encodeURIComponent(name)}`, {
    method: 'POST', body: bytes as BodyInit,
    headers: { 'Content-Type': mime, ...bearer(storedLogin(server)?.token), ...(password ? { 'X-Share-Password': encodeURIComponent(password) } : {}) },
  });
  if (r.status === 401) writeMap('collablogins', baseOf(server), null); // the login has expired
  if (!r.ok) throw await failure(r);
  const b = (await r.json()) as { url: string; token: string; role: CollabRole; owned: boolean };
  const access: CollabAccess = { token: b.token, role: b.role, owned: b.owned, ...(password ? { password } : {}) };
  storeAccess(b.url, access);
  return { url: b.url, access };
}

/** Joins a shared document (with its password, if it has one): this browser's access, kept. */
export async function joinShared(url: string, password?: string): Promise<CollabAccess> {
  const r = await fetch(`${url}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  if (!r.ok) throw await failure(r);
  const b = (await r.json()) as { token: string; role: CollabRole; owned: boolean };
  const access: CollabAccess = { token: b.token, role: b.role, owned: b.owned };
  storeAccess(url, access);
  return access;
}

/**
 * A shared document's description and its snapshot (the document at `version`), with this
 * browser's access (joining first when it has none, which fails with a CollabAuthError asking
 * for the password when the document has one and `password` is not it).
 */
export async function fetchShared(url: string, password?: string): Promise<{ info: CollabInfo; bytes: Uint8Array; version: number; access: CollabAccess }> {
  let access = password === undefined ? storedAccess(url) : null;
  let r = await fetch(url, { headers: { Accept: 'application/json', ...bearer(access?.token) } });
  if (!r.ok) throw await failure(r);
  let info = (await r.json()) as CollabInfo;
  if (!info.role) {
    // No access (or no longer: the token was given back).
    access = await joinShared(url, password);
    r = await fetch(url, { headers: { Accept: 'application/json', ...bearer(access.token) } });
    if (!r.ok) throw await failure(r);
    info = (await r.json()) as CollabInfo;
  }
  access = { ...access!, role: info.role, owned: info.owned };
  storeAccess(url, access);
  const s = await fetch(`${url}/snapshot`, { cache: 'no-store', headers: bearer(access.token) });
  if (!s.ok) throw await failure(s);
  return { info, bytes: new Uint8Array(await s.arrayBuffer()), version: Number(s.headers.get('X-Collab-Version') ?? 0), access };
}

/** How long a client waits after its last confirmed change before it uploads a snapshot. */
const SNAPSHOT_IDLE_MS = 5000;
/** Presence is sent at most this often. */
const PRESENCE_MS = 120;

export type CollabStatus = 'connecting' | 'online' | 'offline';

export class CollabSession<C> {
  readonly url: string;
  readonly client = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  readonly color = colorOf(this.client);
  /** The latest version the document has from the server. */
  version: number;
  /** Local changes the server has not confirmed yet, oldest first (the first `sent` are being sent). */
  pending: C[] = [];
  private sent = 0;
  private posting = false;
  /** After a refusal: the version to wait for before sending again. */
  private waitFor = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private backoff = 500;
  peers = new Map<string, CollabPeer>();
  status: CollabStatus = 'connecting';
  name: string;
  private source: EventSource | null = null;
  private presenceData: unknown = undefined;
  private presenceTimer: ReturnType<typeof setTimeout> | undefined;
  private presenceSent = 0;
  private snapshotTimer: ReturnType<typeof setTimeout> | undefined;
  /** Others' changes waiting to be applied together (one rebase for a burst). */
  private incoming: CollabEntry[] = [];
  private closed = false;
  private readonly adapter: CollabAdapter<C>;
  /** This browser's access to the document. */
  access: CollabAccess;

  constructor(url: string, version: number, user: string, adapter: CollabAdapter<C>, access: CollabAccess = { token: '', role: 'editor', owned: true }) {
    this.url = url;
    this.version = version;
    this.seen = version;
    this.name = user;
    this.adapter = adapter;
    this.access = access;
  }

  /** This user may stop sharing: they shared the document, or its owner has left. */
  get canStop(): boolean { return this.access.role === 'owner' || !this.access.owned; }

  private headers(json = true): Record<string, string> {
    return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...bearer(this.access.token) };
  }
  /** The token in a URL, for what cannot send headers (EventSource, a download link). */
  private get tokenQuery(): string { return this.access.token ? `token=${encodeURIComponent(this.access.token)}` : ''; }

  /** Opens the event stream: the changes since `version`, then every new one. */
  connect(): void {
    const es = new EventSource(`${this.url}/events?client=${this.client}&since=${this.version}${this.tokenQuery ? `&${this.tokenQuery}` : ''}`);
    this.source = es;
    es.addEventListener('change', (e) => this.onChange(JSON.parse((e as MessageEvent<string>).data) as CollabEntry));
    es.addEventListener('ready', () => { this.setStatus('online'); this.sendPresence(true); this.schedule(); });
    es.addEventListener('presence', (e) => {
      const p = JSON.parse((e as MessageEvent<string>).data) as CollabPeer;
      if (p.client === this.client) return;
      this.peers.set(p.client, p);
      this.adapter.changed();
    });
    es.addEventListener('leave', (e) => {
      if (this.peers.delete((JSON.parse((e as MessageEvent<string>).data) as { client: string }).client)) this.adapter.changed();
    });
    es.addEventListener('reset', () => { this.close(); this.adapter.reload(); });
    es.addEventListener('meta', (e) => {
      const m = JSON.parse((e as MessageEvent<string>).data) as { name?: string; owned?: boolean };
      if (m.owned !== undefined && m.owned !== this.access.owned) { this.access = { ...this.access, owned: m.owned }; storeAccess(this.url, this.access); }
      if (m.name) this.adapter.renamed?.(m.name);
      this.adapter.changed();
    });
    es.addEventListener('closed', () => {
      if (this.closed) return;
      this.close();
      storeAccess(this.url, null);
      this.adapter.ended();
    });
    es.onerror = () => {
      if (this.closed) return;
      // The browser reconnects by itself, resuming after the last event (Last-Event-ID).
      this.setStatus(es.readyState === EventSource.CLOSED ? 'offline' : 'connecting');
      this.peers.clear();
      if (es.readyState === EventSource.CLOSED) setTimeout(() => { if (!this.closed && this.source === es) this.connect(); }, 3000);
    };
  }

  close(): void {
    this.closed = true;
    this.source?.close();
    this.source = null;
    clearTimeout(this.retry);
    clearTimeout(this.presenceTimer);
    clearTimeout(this.snapshotTimer);
    this.peers.clear();
  }

  private setStatus(s: CollabStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.adapter.changed();
  }

  /** A local change, already applied to the document. */
  push(c: C): void {
    this.pending.push(c);
    clearTimeout(this.snapshotTimer);
    this.schedule();
  }

  private onChange(e: CollabEntry): void {
    if (e.v <= this.seen) return; // seen already (a replay after reconnecting)
    this.seen = e.v;
    this.incoming.push(e);
    // The stream delivers a burst event by event: applied as one.
    if (!this.busy) { this.busy = true; queueMicrotask(() => void this.applyIncoming()); }
  }

  /** Others' changes are being applied (which may wait for a document to load). */
  private busy = false;
  /** The last version the stream delivered. */
  private seen: number;
  /** The last change applied was this client's: it uploads the snapshot. */
  private lastWasMine = false;

  private async applyIncoming(): Promise<void> {
    try {
      while (this.incoming.length && !this.closed) {
        const batch = this.incoming;
        this.incoming = [];
        let i = 0;
        while (i < batch.length && !this.closed) {
          // Ours, confirmed in order: the oldest pending changes.
          if (batch[i]!.client === this.client) {
            this.pending.shift();
            if (this.sent) this.sent--;
            this.version = batch[i]!.v;
            this.lastWasMine = true;
            i++;
            continue;
          }
          let j = i;
          while (j < batch.length && batch[j]!.client !== this.client) j++;
          try {
            const r = this.adapter.rebase(batch.slice(i, j), this.pending);
            this.pending = r instanceof Promise ? await r : r;
          } catch (err) {
            console.error('Applying a shared change failed', err);
            this.close();
            this.adapter.reload();
            return;
          }
          // Whatever was being sent is refused (it was made on an older version).
          this.sent = 0;
          this.version = batch[j - 1]!.v;
          this.lastWasMine = false;
          i = j;
        }
      }
    } finally {
      this.busy = false;
    }
    if (this.closed) return;
    if (!this.pending.length && this.lastWasMine) this.scheduleSnapshot(); else clearTimeout(this.snapshotTimer);
    this.adapter.changed();
    this.schedule();
  }

  /** Sends the pending changes when nothing is on the way and the stream is up to date. */
  private schedule(): void {
    if (this.closed || this.busy || this.posting || this.sent || !this.pending.length || this.status !== 'online' || this.version < this.waitFor || this.retry) return;
    void this.send();
  }

  private async send(): Promise<void> {
    this.posting = true;
    const batch = this.pending.slice();
    this.sent = batch.length;
    try {
      const r = await fetch(`${this.url}/changes`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({ client: this.client, base: this.version, changes: batch.map((c) => this.adapter.encode(c)) }),
      });
      if (r.status === 409) {
        // Others' changes came first: they arrive in the stream, ours are rebased and sent again.
        this.sent = 0;
        this.waitFor = ((await r.json()) as { version: number }).version;
      } else if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      else this.backoff = 500;
    } catch (e) {
      console.warn('Sending changes failed', e);
      this.sent = 0;
      this.retry = setTimeout(() => { this.retry = undefined; this.schedule(); }, this.backoff);
      this.backoff = Math.min(this.backoff * 2, 10_000);
    } finally {
      this.posting = false;
    }
    this.schedule();
  }

  /** Where this user is in the document (the app's data), sent to the others shortly. */
  setPresence(data: unknown): void {
    this.presenceData = data;
    this.sendPresence();
  }

  private sendPresence(now = false): void {
    if (this.closed || this.status !== 'online') return;
    clearTimeout(this.presenceTimer);
    const wait = now ? 0 : Math.max(0, this.presenceSent + PRESENCE_MS - Date.now());
    this.presenceTimer = setTimeout(() => {
      this.presenceSent = Date.now();
      void fetch(`${this.url}/presence`, {
        method: 'POST', headers: this.headers(),
        body: JSON.stringify({ client: this.client, name: this.name, color: this.color, data: this.presenceData }),
      }).catch(() => {});
    }, wait);
  }

  /** The user's name changed (Tools > Options > User Data). */
  rename(name: string): void {
    this.name = name;
    this.sendPresence(true);
  }

  /**
   * The client whose change was confirmed last uploads the document once nothing has changed for
   * a while: joining then needs fewer changes, and the server's download is current.
   */
  private scheduleSnapshot(): void {
    clearTimeout(this.snapshotTimer);
    this.snapshotTimer = setTimeout(() => {
      if (this.closed || this.pending.length) return;
      const version = this.version;
      void this.adapter.snapshot().then((bytes) => {
        if (this.closed || this.version !== version || this.pending.length) return;
        return fetch(`${this.url}/snapshot?version=${version}`, { method: 'PUT', headers: this.headers(false), body: bytes as BodyInit });
      }).catch((e) => console.warn('Uploading the snapshot failed', e));
    }, SNAPSHOT_IDLE_MS);
  }

  /** The server's copy of the document as a download (its last snapshot). */
  get downloadUrl(): string { return `${this.url}/download${this.tokenQuery ? `?${this.tokenQuery}` : ''}`; }

  /** Renames the shared document for everyone. */
  renameDocument(name: string): void {
    void fetch(this.url, { method: 'PATCH', headers: this.headers(), body: JSON.stringify({ name }) }).catch(() => {});
  }

  /**
   * Leaves the shared document: the session ends and this browser gives its access back. When the
   * owner leaves, the others may stop sharing.
   */
  leave(): void {
    this.close();
    storeAccess(this.url, null);
    void fetch(`${this.url}/leave`, { method: 'POST', headers: this.headers(false), keepalive: true }).catch(() => {});
  }

  /** Stops sharing: the server deletes the document, everyone else's session ends. */
  async stop(): Promise<void> {
    const r = await fetch(this.url, { method: 'DELETE', headers: this.headers(false) });
    if (!r.ok && r.status !== 404) throw await failure(r);
    this.close();
    storeAccess(this.url, null);
  }
}
