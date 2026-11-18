// The collaboration server (workspace-collab-server/server.ts): sharing, ordering changes, the
// event stream, presence and snapshots.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addUser, createCollabServer } from '../../workspace-collab-server/server.ts';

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

let token = '';
const auth = (t = token): Record<string, string> => (t ? { Authorization: `Bearer ${t}` } : {});
const post = (url: string, body: unknown, t = token) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth(t) }, body: JSON.stringify(body) });
const get = (url: string, t = token) => fetch(url, { headers: auth(t) });
const share = (server: string, headers: Record<string, string> = {}) =>
  fetch(`${server}/doc?app=writer&name=Report`, { method: 'POST', headers: { 'Content-Type': 'application/vnd.oasis.opendocument.text', ...headers }, body: new Uint8Array([1, 2, 3]) });

describe('Collaboration server', () => {
  let url = '';
  it('shares a document and serves its snapshot', async () => {
    const r = await share(base);
    expect(r.status).toBe(201);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const b = (await r.json()) as { url: string; token: string; role: string };
    url = b.url;
    token = b.token;
    expect(b.role).toBe('owner');
    expect(url).toMatch(/\/doc\/[a-z0-9]+$/);
    const info = await (await get(url)).json();
    expect(info).toMatchObject({ app: 'writer', name: 'Report', version: 0, snapshotVersion: 0, role: 'owner', owned: true, protected: false });
    const s = await get(`${url}/snapshot`);
    expect(s.headers.get('x-collab-version')).toBe('0');
    expect([...new Uint8Array(await s.arrayBuffer())]).toEqual([1, 2, 3]);
    const d = await fetch(`${url}/download?token=${token}`);
    expect(d.headers.get('content-disposition')).toContain('Report.odt');
    // Without a token: only what joining needs.
    expect(await (await fetch(url)).json()).toEqual({ id: b.url.split('/').pop(), app: 'writer', protected: false });
    expect((await fetch(`${url}/snapshot`)).status).toBe(401);
  });

  it('orders changes: only those made on the latest version are accepted', async () => {
    expect((await post(`${url}/changes`, { client: 'a', base: 0, changes: [{ n: 1 }, { n: 2 }] })).status).toBe(200);
    const late = await post(`${url}/changes`, { client: 'b', base: 1, changes: [{ n: 3 }] });
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ version: 2 });
    expect((await post(`${url}/changes`, { client: 'b', base: 2, changes: [{ n: 3 }] })).status).toBe(200);
    expect((await (await get(url)).json()).version).toBe(3);
  });

  it('streams the changes since a version, then new ones and presence', async () => {
    const seen = events(`${url}/events?client=c&since=1&token=${token}`, (e) => e.some((x) => x.event === 'presence'));
    await new Promise((r) => setTimeout(r, 100));
    await post(`${url}/presence`, { client: 'c', name: 'Cleo', color: '#123456', data: { node: 3 } });
    const e = await seen;
    expect(e.filter((x) => x.event === 'change').map((x) => [x.data.v, x.data.client, x.data.change.n])).toEqual([[2, 'a', 2], [3, 'b', 3]]);
    expect(e.find((x) => x.event === 'presence')!.data).toMatchObject({ client: 'c', name: 'Cleo', data: { node: 3 } });
    // Resuming after an event id.
    const resumed = await events(`${url}/events?client=c&token=${token}`, (x) => x.some((y) => y.event === 'ready'), { 'Last-Event-ID': '2' });
    expect(resumed.filter((x) => x.event === 'change').map((x) => x.data.v)).toEqual([3]);
  });

  it('keeps an uploaded snapshot and asks clients too far behind to reload', async () => {
    const r = await fetch(`${url}/snapshot?version=3`, { method: 'PUT', headers: auth(), body: new Uint8Array([9]) });
    expect(r.status).toBe(200);
    const s = await get(`${url}/snapshot`);
    expect(s.headers.get('x-collab-version')).toBe('3');
    expect([...new Uint8Array(await s.arrayBuffer())]).toEqual([9]);
    // One change is kept behind the snapshot (keepBehindSnapshot): version 0 is gone.
    const e = await events(`${url}/events?client=d&since=0&token=${token}`, (x) => x.some((y) => y.event === 'ready'));
    expect(e[0]!.event).toBe('reset');
    const ok = await events(`${url}/events?client=d&since=2&token=${token}`, (x) => x.some((y) => y.event === 'ready'));
    expect(ok.filter((x) => x.event === 'change').map((x) => x.data.v)).toEqual([3]);
  });

  it('reloads documents from disk', async () => {
    const other = createCollabServer({ dir });
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const u = url.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${(other.address() as AddressInfo).port}`);
    expect(await (await get(u)).json()).toMatchObject({ version: 3, snapshotVersion: 3, name: 'Report' });
    other.close();
  });

  it('rejects what it does not know', async () => {
    expect((await fetch(`${base}/doc/nosuchdocument1`)).status).toBe(404);
    expect((await fetch(`${base}/doc?app=Writer!`, { method: 'POST', body: 'x' })).status).toBe(400);
    expect((await post(`${url}/changes`, { client: 'a' })).status).toBe(400);
  });

  it('joins with the password, refuses wrong ones and slows down guessing', async () => {
    const r = await share(base, { 'X-Share-Password': 'ab12CD' });
    const { url: u } = (await r.json()) as { url: string };
    expect(await (await fetch(u)).json()).toMatchObject({ protected: true });
    const none = await post(`${u}/join`, {}, '');
    expect(none.status).toBe(401);
    expect(await none.json()).toMatchObject({ password: true });
    expect((await post(`${u}/join`, { password: 'ab12cd' }, '')).status).toBe(401);
    const ok = await post(`${u}/join`, { password: 'ab12CD' }, '');
    expect(ok.status).toBe(200);
    const j = (await ok.json()) as { token: string; role: string; owned: boolean };
    expect(j).toMatchObject({ role: 'editor', owned: true });
    expect(await (await get(u, j.token)).json()).toMatchObject({ role: 'editor', name: 'Report' });
    for (let i = 0; i < 9; i++) await post(`${u}/join`, { password: 'xxxxxx' }, '');
    expect((await post(`${u}/join`, { password: 'ab12CD' }, '')).status).toBe(429);
  });

  it('lets the owner stop sharing; editors only once the owner has left', async () => {
    const r = await share(base);
    const { url: u, token: owner } = (await r.json()) as { url: string; token: string };
    const join = async () => ((await (await post(`${u}/join`, {}, '')).json()) as { token: string }).token;
    const ed1 = await join(), ed2 = await join();
    expect((await fetch(u, { method: 'DELETE', headers: auth(ed1) })).status).toBe(403);
    // The owner leaves: the others are told, and may now stop.
    const told = events(`${u}/events?client=e&token=${ed1}`, (e) => e.some((x) => x.event === 'meta'));
    await new Promise((res) => setTimeout(res, 100));
    expect((await post(`${u}/leave`, {}, owner)).status).toBe(204);
    expect((await told).find((x) => x.event === 'meta')!.data).toMatchObject({ owned: false });
    expect((await get(u, owner)).status).toBe(200);
    expect((await (await get(u, owner)).json()).role).toBeUndefined(); // the token was given back
    expect((await get(`${u}/snapshot`, owner)).status).toBe(401);
    // Stopping: everyone with the document open is told, and it is gone.
    const closed = events(`${u}/events?client=f&token=${ed2}`, (e) => e.some((x) => x.event === 'closed'));
    await new Promise((res) => setTimeout(res, 100));
    expect((await fetch(u, { method: 'DELETE', headers: auth(ed1) })).status).toBe(204);
    expect((await closed).some((x) => x.event === 'closed')).toBe(true);
    expect((await get(u, ed2)).status).toBe(404);
  });

  it('asks for a login to share when the server requires one', async () => {
    const adir = mkdtempSync(join(tmpdir(), 'collab-auth-'));
    await addUser(adir, 'Ann@Example.org', 'correct horse');
    const srv = createCollabServer({ dir: adir, requireLogin: true });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      expect(await (await fetch(`${b}/`)).json()).toMatchObject({ loginRequired: true });
      const anon = await share(b);
      expect(anon.status).toBe(401);
      expect(await anon.json()).toMatchObject({ login: true });
      expect((await post(`${b}/login`, { email: 'ann@example.org', password: 'wrong' }, '')).status).toBe(401);
      expect((await post(`${b}/login`, { email: 'bob@example.org', password: 'correct horse' }, '')).status).toBe(401);
      const l = await post(`${b}/login`, { email: 'ann@example.org', password: 'correct horse' }, '');
      expect(l.status).toBe(200);
      const { token: session } = (await l.json()) as { token: string };
      expect(await (await get(`${b}/me`, session)).json()).toEqual({ email: 'ann@example.org' });
      const shared = await share(b, auth(session));
      expect(shared.status).toBe(201);
      // Joining needs no account.
      const { url: u } = (await shared.json()) as { url: string };
      expect((await post(`${u}/join`, {}, '')).status).toBe(200);
      // A logged out token no longer shares.
      expect((await post(`${b}/logout`, {}, session)).status).toBe(204);
      expect((await share(b, auth(session))).status).toBe(401);
    } finally {
      srv.closeAllConnections();
      srv.close();
      rmSync(adir, { recursive: true, force: true });
    }
  });

  it('logs what happens, more with each level of verbosity, never passwords or tokens', async () => {
    const run = async (verbose: number) => {
      const lines: string[] = [];
      const ldir = mkdtempSync(join(tmpdir(), 'collab-log-'));
      const srv = createCollabServer({ dir: ldir, verbose, log: (l) => lines.push(l) });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      try {
        const { url: u, token: t } = (await (await share(b, { 'X-Share-Password': 'SECRET9' })).json()) as { url: string; token: string };
        await post(`${u}/join`, { password: 'WRONG99' }, '');
        await post(`${u}/join`, { password: 'SECRET9' }, '');
        const seen = events(`${u}/events?client=c1&token=${t}`, (e) => e.some((x) => x.event === 'presence'));
        await new Promise((r) => setTimeout(r, 100));
        await post(`${u}/presence`, { client: 'c1', name: 'Ann', color: '#000', data: { node: 7 } }, t);
        await seen;
        await post(`${u}/changes`, { client: 'c1', base: 0, changes: [{ steps: [{ at: 3 }], state: {} }] }, t);
        await fetch(u, { method: 'DELETE', headers: auth(t) });
        return { text: lines.join('\n'), token: t };
      } finally {
        srv.closeAllConnections();
        srv.close();
        rmSync(ldir, { recursive: true, force: true });
      }
    };
    expect((await run(0)).text).toBe('');
    const v1 = (await run(1)).text;
    expect(v1).toMatch(/shared \(writer, with a password\)/);
    expect(v1).toMatch(/join refused \(wrong password\)/);
    expect(v1).toMatch(/joined with the password/);
    expect(v1).toMatch(/connected/);
    expect(v1).toMatch(/sharing stopped by the owner/);
    expect(v1).not.toMatch(/change/);
    expect(v1).not.toMatch(/Ann|from 127/);
    const v2 = (await run(2)).text;
    expect(v2).toMatch(/1 change → version 1 · "Ann" \(client c1\) · \d+ B · steps/);
    expect(v2).toMatch(/by anonymous · "Report" · 3 B application\/vnd\.oasis\.opendocument\.text/);
    expect(v2).not.toMatch(/from 127|\{"node":7\}/);
    const { text: v3, token: t3 } = await run(3);
    expect(v3).toMatch(/from 127\.0\.0\.1/);
    expect(v3).toContain('[{"steps":[{"at":3}],"state":{}}]');
    expect(v3).toContain('{"node":7}');
    expect(v3).toMatch(/POST \/doc\/\w+\/changes → 200/);
    for (const secret of ['SECRET9', 'WRONG99', t3]) expect(v3).not.toContain(secret);
  });
});
