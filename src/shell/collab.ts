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
// This module knows nothing of documents: the app gives a CollabAdapter.

/** A change as the server streams it: `change` is the app's own JSON. */
export interface CollabEntry { v: number; client: string; time: number; change: unknown }

/** Another user with the document open, and where they are (the app's presence data). */
export interface CollabPeer { client: string; name: string; color: string; data?: unknown }

/** The shared document as the server describes it (GET <url>). */
export interface CollabInfo { id: string; app: string; name: string; mime: string; version: number; snapshotVersion: number; clients: { client: string; name: string; color: string }[] }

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
}

/** The colours of users' cursors and initials, by client. */
const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#c2255c', '#7048e8', '#0c8599', '#e67700', '#5c940d', '#a61e4d', '#364fc7'];
export const colorOf = (client: string): string => {
  let h = 0;
  for (const ch of client) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
};

/** The document URL of an invitation link (`?url=` of the app's page), or null. */
export function sharedUrlOf(search: string): string | null {
  const url = new URLSearchParams(search).get('url');
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href.replace(/\/$/, '') : null;
  } catch { return null; }
}

/** The link that invites others to a shared document: the app's page with `?url=`. */
export function inviteLink(docUrl: string, page = location.href): string {
  const u = new URL(page);
  u.search = '';
  u.hash = '';
  u.searchParams.set('url', docUrl);
  return u.href;
}

/** Shares a document: uploads its file, returns the shared document's URL. */
export async function shareDocument(server: string, app: string, name: string, bytes: Uint8Array, mime: string): Promise<string> {
  const base = server.replace(/\/+$/, '');
  const r = await fetch(`${base}/doc?app=${encodeURIComponent(app)}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': mime }, body: bytes as BodyInit });
  if (!r.ok) throw new Error(`${r.status} ${(await r.json().catch(() => ({}))).error ?? r.statusText}`);
  return ((await r.json()) as { url: string }).url;
}

/** A shared document's description and its snapshot (the document at `version`). */
export async function fetchShared(url: string): Promise<{ info: CollabInfo; bytes: Uint8Array; version: number }> {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'The shared document does not exist (any more).' : `${r.status} ${r.statusText}`);
  const info = (await r.json()) as CollabInfo;
  const s = await fetch(`${url}/snapshot`, { cache: 'no-store' });
  if (!s.ok) throw new Error(`${s.status} ${s.statusText}`);
  return { info, bytes: new Uint8Array(await s.arrayBuffer()), version: Number(s.headers.get('X-Collab-Version') ?? 0) };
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

  constructor(url: string, version: number, user: string, adapter: CollabAdapter<C>) {
    this.url = url;
    this.version = version;
    this.seen = version;
    this.name = user;
    this.adapter = adapter;
  }

  /** Opens the event stream: the changes since `version`, then every new one. */
  connect(): void {
    const es = new EventSource(`${this.url}/events?client=${this.client}&since=${this.version}`);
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
        method: 'POST', headers: { 'Content-Type': 'application/json' },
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
        method: 'POST', headers: { 'Content-Type': 'application/json' },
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
        return fetch(`${this.url}/snapshot?version=${version}`, { method: 'PUT', body: bytes as BodyInit });
      }).catch((e) => console.warn('Uploading the snapshot failed', e));
    }, SNAPSHOT_IDLE_MS);
  }

  /** The server's copy of the document as a download (its last snapshot). */
  get downloadUrl(): string { return `${this.url}/download`; }
}
