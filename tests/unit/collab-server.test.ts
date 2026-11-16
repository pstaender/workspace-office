// The collaboration server (workspace-collab-server/server.ts): sharing, ordering changes, the
// event stream, presence and snapshots.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollabServer } from '../../workspace-collab-server/server.ts';

let base = '';
let dir = '';
let close: () => void = () => {};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'collab-'));
  const server = createCollabServer({ dir, keepBehindSnapshot: 1 });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => { server.closeAllConnections(); server.close(); };
});
afterAll(() => { close(); rmSync(dir, { recursive: true, force: true }); });

/** Reads Server-Sent Events from a stream until `until` says so. */
async function events(url: string, until: (e: { event: string; data: any }[]) => boolean, headers: Record<string, string> = {}) {
  const ac = new AbortController();
  const r = await fetch(url, { signal: ac.signal, headers });
  const reader = r.body!.getReader();
  const out: { event: string; data: any; id?: string }[] = [];
  let buf = '';
  const dec = new TextDecoder();
  while (!until(out)) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let k;
    while ((k = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, k);
      buf = buf.slice(k + 2);
      const ev: { event: string; data: any; id?: string } = { event: 'message', data: null };
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) ev.event = line.slice(7);
        else if (line.startsWith('data: ')) ev.data = JSON.parse(line.slice(6));
        else if (line.startsWith('id: ')) ev.id = line.slice(4);
      }
      if (ev.data !== null) out.push(ev);
    }
  }
  ac.abort();
  return out;
}

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('Collaboration server', () => {
  let url = '';
  it('shares a document and serves its snapshot', async () => {
    const r = await fetch(`${base}/doc?app=writer&name=Report`, { method: 'POST', headers: { 'Content-Type': 'application/vnd.oasis.opendocument.text' }, body: new Uint8Array([1, 2, 3]) });
    expect(r.status).toBe(201);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    url = ((await r.json()) as { url: string }).url;
    expect(url).toMatch(/\/doc\/[a-z0-9]+$/);
    const info = await (await fetch(url)).json();
    expect(info).toMatchObject({ app: 'writer', name: 'Report', version: 0, snapshotVersion: 0 });
    const s = await fetch(`${url}/snapshot`);
    expect(s.headers.get('x-collab-version')).toBe('0');
    expect([...new Uint8Array(await s.arrayBuffer())]).toEqual([1, 2, 3]);
    const d = await fetch(`${url}/download`);
    expect(d.headers.get('content-disposition')).toContain('Report.odt');
  });

  it('orders changes: only those made on the latest version are accepted', async () => {
    expect((await post(`${url}/changes`, { client: 'a', base: 0, changes: [{ n: 1 }, { n: 2 }] })).status).toBe(200);
    const late = await post(`${url}/changes`, { client: 'b', base: 1, changes: [{ n: 3 }] });
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ version: 2 });
    expect((await post(`${url}/changes`, { client: 'b', base: 2, changes: [{ n: 3 }] })).status).toBe(200);
    expect((await (await fetch(url)).json()).version).toBe(3);
  });

  it('streams the changes since a version, then new ones and presence', async () => {
    const seen = events(`${url}/events?client=c&since=1`, (e) => e.some((x) => x.event === 'presence'));
    await new Promise((r) => setTimeout(r, 100));
    await post(`${url}/presence`, { client: 'c', name: 'Cleo', color: '#123456', data: { node: 3 } });
    const e = await seen;
    expect(e.filter((x) => x.event === 'change').map((x) => [x.data.v, x.data.client, x.data.change.n])).toEqual([[2, 'a', 2], [3, 'b', 3]]);
    expect(e.find((x) => x.event === 'presence')!.data).toMatchObject({ client: 'c', name: 'Cleo', data: { node: 3 } });
    // Resuming after an event id.
    const resumed = await events(`${url}/events?client=c`, (x) => x.some((y) => y.event === 'ready'), { 'Last-Event-ID': '2' });
    expect(resumed.filter((x) => x.event === 'change').map((x) => x.data.v)).toEqual([3]);
  });

  it('keeps an uploaded snapshot and asks clients too far behind to reload', async () => {
    const r = await fetch(`${url}/snapshot?version=3`, { method: 'PUT', body: new Uint8Array([9]) });
    expect(r.status).toBe(200);
    const s = await fetch(`${url}/snapshot`);
    expect(s.headers.get('x-collab-version')).toBe('3');
    expect([...new Uint8Array(await s.arrayBuffer())]).toEqual([9]);
    // One change is kept behind the snapshot (keepBehindSnapshot): version 0 is gone.
    const e = await events(`${url}/events?client=d&since=0`, (x) => x.some((y) => y.event === 'ready'));
    expect(e[0]!.event).toBe('reset');
    const ok = await events(`${url}/events?client=d&since=2`, (x) => x.some((y) => y.event === 'ready'));
    expect(ok.filter((x) => x.event === 'change').map((x) => x.data.v)).toEqual([3]);
  });

  it('reloads documents from disk', async () => {
    const other = createCollabServer({ dir });
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const u = url.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${(other.address() as AddressInfo).port}`);
    expect(await (await fetch(u)).json()).toMatchObject({ version: 3, snapshotVersion: 3, name: 'Report' });
    other.close();
  });

  it('rejects what it does not know', async () => {
    expect((await fetch(`${base}/doc/nosuchdocument1`)).status).toBe(404);
    expect((await fetch(`${base}/doc?app=Writer!`, { method: 'POST', body: 'x' })).status).toBe(400);
    expect((await post(`${url}/changes`, { client: 'a' })).status).toBe(400);
  });
});
