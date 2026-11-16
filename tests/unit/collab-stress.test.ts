import { describe, expect, it } from 'vitest';
import { SwDoc, snap } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { ExportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';
import type { CollabEntry } from '../../src/shell/collab.ts';
import { WriterCollab } from '../../src/writer/collab.ts';
import { enc } from '../../src/writer/collabsteps.ts';
const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => [...t].length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
describe('stress', () => {
  for (let seed0 = 1; seed0 <= 25; seed0++) it(`seed ${seed0}`, async () => {
    let seed = seed0 * 7919;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const log: CollabEntry[] = [];
    const mk = () => {
      const sh = new SwWrtShell(new SwDoc(), mono);
      sh.Insert('Alpha'); sh.SplitNode(); sh.Insert('Beta'); sh.SplitNode(); sh.Insert('Gamma');
      const collab = new WriterCollab({ document: sh.m_pDoc, remoteChanged: (r) => sh.m_pDoc.Changed(r), collabNotice: () => {}, exportOdt: (d) => ExportODT(d, []), replaceDocument: async () => {}, rejoin: () => {}, peersChanged: () => {} }, 'http://x/doc/t', 0, 'U');
      return { sh, collab };
    };
    const cs = [mk(), mk(), mk()];
    const post = (c: typeof cs[0]) => { c.collab.flush(); const s = c.collab.session; if (!s.pending.length || s.version !== log.length) return; for (const ch of s.pending) log.push({ v: log.length + 1, client: s.client, time: 0, change: JSON.parse(JSON.stringify(c.collab.encode(ch))) }); };
    const deliver = async (c: typeof cs[0]) => { const s = c.collab.session as unknown as { onChange(e: CollabEntry): void; version: number }; for (const e of log.slice(s.version)) s.onChange(e); for (let i = 0; i < 5; i++) await Promise.resolve(); };
    const texts = (c: typeof cs[0]) => { const nodes = c.sh.m_pDoc.GetNodes(); const out = []; for (let i = nodes.BodyStart(); i < nodes.Count(); i++) { const n = nodes.node(i); if (n.IsTextNode()) out.push(n); } return out; };
    for (let round = 0; round < 60; round++) {
      for (const c of cs) {
        const ps = texts(c); const n = ps[rnd(ps.length)]!; const p = rnd(n.Len() + 1);
        c.sh.SelectRange(n, p, p);
        const op = rnd(12);
        if (op < 4) c.sh.Insert('xyz'[rnd(3)]!);
        else if (op === 4) c.sh.SplitNode();
        else if (op === 5) c.sh.DelLeft();
        else if (op === 6) c.sh.DelRight();
        else if (op === 7) c.sh.Undo();
        else if (op === 8) { c.sh.SelectRange(n, 0, n.Len()); c.sh.SetCharAttr({ RES_CHRATR_WEIGHT: true }); }
        else if (op === 9) c.sh.SetTextFormatColl(['Heading 1', 'Text Body', 'Standard'][rnd(3)]!);
        else if (op === 10) { const id = c.sh.InsertPostIt('U'); c.sh.m_pDoc.SetAnnotation(id, { text: 'n' + round }); }
        else { const q = Math.min(n.Len(), p + 2); c.sh.SelectRange(n, p, q); c.sh.DelRight(); }
      }
      for (const c of cs) if (rnd(2)) post(c);
      for (const c of cs) if (rnd(2)) await deliver(c);
    }
    for (let r = 0; r < 10; r++) for (const c of cs) { post(c); await deliver(c); }
    const model = (c: typeof cs[0]) => { const nodes = c.sh.m_pDoc.GetNodes(); const all = []; for (let i = 0; i < nodes.Count(); i++) all.push(enc(snap(nodes.node(i)))); return JSON.stringify(all); };
    expect(model(cs[1]!)).toBe(model(cs[0]!));
    expect(model(cs[2]!)).toBe(model(cs[0]!));
  });
});
