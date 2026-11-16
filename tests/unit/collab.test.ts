// Shared editing of Writer documents (src/writer/collab.ts, collabsteps.ts, src/shell/collab.ts):
// clients edit at the same time, an in-memory server orders their changes as the collaboration
// server does, and every client must end with the same document.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SwDoc, snap } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import type { SwTextNode } from '../../src/lo/sw/inc/ndtxt.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';
import type { CollabEntry } from '../../src/shell/collab.ts';
import { WriterCollab } from '../../src/writer/collab.ts';
import { enc, mergeText, transform } from '../../src/writer/collabsteps.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => [...t].length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };

interface Client { sh: SwWrtShell; collab: WriterCollab; notices: string[] }

/** The server: the log of accepted changes. */
class Server {
  log: CollabEntry[] = [];
  /** POST changes: accepted when the client has seen every change. */
  post(c: Client): boolean {
    c.collab.flush();
    const s = c.collab.session;
    if (!s.pending.length) return true;
    if (s.version !== this.log.length) return false;
    for (const ch of s.pending) this.log.push({ v: this.log.length + 1, client: s.client, time: 0, change: JSON.parse(JSON.stringify(c.collab.encode(ch))) });
    return true;
  }
  /** The event stream: the changes the client has not seen. */
  async deliver(c: Client): Promise<void> {
    const s = c.collab.session as unknown as { onChange(e: CollabEntry): void; version: number };
    for (const e of this.log.slice(s.version)) s.onChange(e);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
  /** Everyone sends and receives until nothing is pending. */
  async settle(clients: Client[]): Promise<void> {
    for (let round = 0; round < 10; round++) {
      for (const c of clients) { this.post(c); await this.deliver(c); }
      if (clients.every((c) => !c.collab.session.pending.length && c.collab.session.version === this.log.length)) break;
    }
    for (const c of clients) await this.deliver(c);
  }
}

function client(setup: (sh: SwWrtShell) => void = () => {}, doc = new SwDoc()): Client {
  const sh = new SwWrtShell(doc, mono);
  setup(sh);
  const notices: string[] = [];
  const collab = new WriterCollab({
    document: sh.m_pDoc,
    remoteChanged: (r) => sh.m_pDoc.Changed(r),
    collabNotice: (k) => notices.push(k),
    exportOdt: (d) => ExportODT(d, []),
    replaceDocument: async () => {},
    rejoin: () => {},
    peersChanged: () => {},
  }, 'http://localhost/doc/test', 0, 'User');
  return { sh, collab, notices };
}

const body = (c: Client): string[] => {
  const out: string[] = [];
  const nodes = c.sh.m_pDoc.GetNodes();
  for (let i = nodes.BodyStart(); i < nodes.Count(); i++) { const n = nodes.node(i); if (n.IsTextNode()) out.push(n.GetText()); }
  return out;
};
const model = (c: Client): string => {
  const nodes = c.sh.m_pDoc.GetNodes();
  const all: unknown[] = [];
  for (let i = 0; i < nodes.Count(); i++) all.push(enc(snap(nodes.node(i))));
  return JSON.stringify(all);
};
const para = (c: Client, k: number): SwTextNode => {
  const nodes = c.sh.m_pDoc.GetNodes();
  let seen = 0;
  for (let i = nodes.BodyStart(); i < nodes.Count(); i++) { const n = nodes.node(i); if (n.IsTextNode() && seen++ === k) return n; }
  throw new Error(`no paragraph ${k}`);
};
const at = (c: Client, k: number, pos: number) => { const n = para(c, k); c.sh.SelectRange(n, pos, pos); };

const three = (sh: SwWrtShell) => { sh.Insert('Alpha'); sh.SplitNode(); sh.Insert('Beta'); sh.SplitNode(); sh.Insert('Gamma'); };

describe('Shared editing', () => {
  it('applies edits of different paragraphs made at the same time', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    at(a, 0, 5); a.sh.Insert(' one');
    at(b, 2, 5); b.sh.Insert(' three');
    await server.settle([a, b]);
    expect(body(a)).toEqual(['Alpha one', 'Beta', 'Gamma three']);
    expect(model(b)).toBe(model(a));
  });

  it('merges typing in the same paragraph', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    at(a, 1, 0); for (const ch of 'Big ') a.sh.Insert(ch);
    at(b, 1, 4); for (const ch of ' end') b.sh.Insert(ch);
    await server.settle([a, b]);
    expect(body(a)).toEqual(['Alpha', 'Big Beta end', 'Gamma']);
    expect(model(b)).toBe(model(a));
    expect(a.notices).toEqual([]);
    // Each cursor stays after what its user typed.
    expect(b.sh.m_pCursor.GetPoint().GetContentIndex()).toBe('Big Beta end'.length);
    expect(a.sh.m_pCursor.GetPoint().GetContentIndex()).toBe('Big '.length);
  });

  it('merges splitting a paragraph with typing in it', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    at(a, 1, 2); a.sh.SplitNode();
    at(b, 1, 4); b.sh.Insert('!');
    await server.settle([a, b]);
    expect(body(a)).toEqual(['Alpha', 'Be', 'ta!', 'Gamma']);
    expect(model(b)).toBe(model(a));
  });

  it('follows paragraphs inserted and deleted elsewhere', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    at(a, 0, 5); a.sh.SplitNode(); a.sh.Insert('New');
    at(b, 2, 0); b.sh.Insert('>');
    await server.settle([a, b]);
    expect(body(b)).toEqual(['Alpha', 'New', 'Beta', '>Gamma']);
    expect(model(b)).toBe(model(a));
    // Deleting a paragraph join on one side, typing two paragraphs on.
    at(a, 0, 5); a.sh.DelRight();
    at(b, 3, 6); b.sh.Insert('?');
    await server.settle([a, b]);
    expect(body(a)).toEqual(['AlphaNew', 'Beta', '>Gamma?']);
    expect(model(b)).toBe(model(a));
  });

  it('lets the first change win a conflict it cannot merge, and says so', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    // Both replace the same word.
    a.sh.SelectRange(para(a, 1), 0, 4); a.sh.Insert('Bravo');
    b.sh.SelectRange(para(b, 1), 0, 4); b.sh.Insert('Bet');
    server.post(a);
    await server.settle([a, b]);
    expect(body(a)).toEqual(['Alpha', 'Bravo', 'Gamma']);
    expect(model(b)).toBe(model(a));
    expect(b.notices).toContain('conflict');
  });

  it('shares comments and replies, styles and formatting', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    a.sh.SelectRange(para(a, 0), 0, 5);
    const id = a.sh.InsertPostIt('Ann');
    a.sh.m_pDoc.SetAnnotation(id, { text: 'Look here' });
    at(b, 2, 0); b.sh.SetTextFormatColl('Heading 1');
    await server.settle([a, b]);
    const note = b.sh.m_pDoc.GetAnnotations().find((x) => x.field.id === id)!;
    expect(note.field).toMatchObject({ author: 'Ann', text: 'Look here' });
    // Ids made by different clients differ.
    expect(id.startsWith(a.collab.session.client.slice(0, 6))).toBe(true);
    const reply = b.sh.ReplyPostIt(id, 'Bob');
    b.sh.m_pDoc.SetAnnotation(reply!, { text: 'Done' });
    await server.settle([a, b]);
    expect(a.sh.m_pDoc.GetAnnotations().find((x) => x.field.id === reply)!.field).toMatchObject({ parent: id, author: 'Bob', text: 'Done' });
    expect(para(a, 2).GetTextColl().GetName()).toBe('Heading 1');
    expect(model(b)).toBe(model(a));
  });

  it('keeps the local undo history over others\' changes elsewhere', async () => {
    const server = new Server();
    const a = client(three), b = client(three);
    at(a, 2, 5); a.sh.Insert(' mine');
    await server.settle([a, b]);
    at(b, 0, 0); b.sh.SplitNode(); b.sh.Insert('Top');
    await server.settle([a, b]);
    a.sh.Undo();
    await server.settle([a, b]);
    expect(body(a)).toEqual(['', 'TopAlpha', 'Beta', 'Gamma']);
    expect(model(b)).toBe(model(a));
  });

  it('converges over many random edits', async () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const server = new Server();
    const cs = [client(three), client(three), client(three)];
    for (let round = 0; round < 40; round++) {
      for (const c of cs) {
        const k = rnd(body(c).length), n = para(c, k);
        const p = rnd(n.Len() + 1);
        c.sh.SelectRange(n, p, p);
        const op = rnd(6);
        if (op < 3) c.sh.Insert('xyz'[rnd(3)]!);
        else if (op === 3) c.sh.SplitNode();
        else if (op === 4) c.sh.DelLeft();
        else c.sh.DelRight();
      }
      // Some clients send, some receive, in a random order.
      for (const c of cs) if (rnd(2)) server.post(c);
      for (const c of cs) if (rnd(2)) await server.deliver(c);
    }
    await server.settle(cs);
    expect(model(cs[1]!)).toBe(model(cs[0]!));
    expect(model(cs[2]!)).toBe(model(cs[0]!));
  });

  it('shares a document read from a file', async () => {
    const bytes = new Uint8Array(readFileSync('specs/writer/versions.odt'));
    const server = new Server();
    const a = client(() => {}, (await ImportODT(bytes)).doc), b = client(() => {}, (await ImportODT(bytes)).doc);
    expect(model(b)).toBe(model(a));
    at(a, 0, 0); a.sh.Insert('A');
    at(b, 0, 0); b.sh.Insert('B');
    await server.settle([a, b]);
    expect(model(b)).toBe(model(a));
  });
});

describe('Shared editing: merging', () => {
  const text = (t: string) => ({ t: 'text' as const, text: t, hints: [], coll: new SwDoc().FindTextFormatCollByName('Standard')!, set: {}, flys: [] });
  it('merges two insertions and an insertion with a deletion', () => {
    expect(mergeText([text('abc')], [text('aXbc')], [text('abcY')])!.map((n) => n.text)).toEqual(['aXbcY']);
    expect(mergeText([text('abcdef')], [text('abef')], [text('abcdefZ')])!.map((n) => n.text)).toEqual(['abefZ']);
    // The same place: theirs first.
    expect(mergeText([text('ab')], [text('aXb')], [text('aYb')])!.map((n) => n.text)).toEqual(['aYXb']);
    // The same characters changed: no merge.
    expect(mergeText([text('abcd')], [text('aXd')], [text('aYd')])).toBeNull();
  });
  it('moves steps on other nodes', () => {
    const s = (at: number, del: number, n: number) => ({ at, del, before: Array.from({ length: del }, () => text('o')), after: Array.from({ length: n }, () => text('n')) });
    const r = transform(s(10, 1, 3), s(2, 1, 1));
    expect(r.mine!.at).toBe(10);
    expect(transform(s(2, 1, 3), s(10, 1, 1)).theirs.at).toBe(12);
  });
});

describe('Comment replies', () => {
  it('answer a comment right behind it, keep their thread in ODT, and resolve and delete as a thread', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Some text');
    sh.SelectRange(sh.m_pCursor.GetPoint().GetNode(), 0, 4);
    const top = sh.InsertPostIt('Ann');
    sh.EndDoc();
    const r1 = sh.ReplyPostIt(top, 'Bob')!;
    const r2 = sh.ReplyPostIt(r1, 'Cid')!;
    const doc = sh.m_pDoc;
    expect(doc.GetCommentThread(r2).map((f) => f.id)).toEqual([top, r1, r2]);
    expect(doc.GetTopReplyNote(r2)!.id).toBe(top);
    const back = (await ImportODT(await ExportODT(doc))).doc;
    const fields = back.GetAnnotations().map((a) => a.field);
    expect(fields.map((f) => [f.author, fields.find((p) => p.id === f.parent)?.author ?? null])).toEqual([['Ann', null], ['Bob', 'Ann'], ['Cid', 'Bob']]);
    doc.ToggleResolvedForThread(sh.m_pCursor, r1);
    expect(doc.GetAnnotations().map((a) => a.field.resolved)).toEqual([true, true, true]);
    sh.Undo();
    expect(doc.GetAnnotations().map((a) => a.field.resolved)).toEqual([false, false, false]);
    doc.DeleteAnnotations(sh.m_pCursor, doc.GetCommentThread(r2).map((f) => f.id));
    expect(doc.GetAnnotations()).toEqual([]);
  });
});
