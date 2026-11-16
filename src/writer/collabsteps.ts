// Shared editing in Writer (not a port): what a change to a document is, how it goes over the wire,
// and how two changes made at the same time are put one after the other.
//
// A change is a list of steps, each replacing a range of the node array (SwDoc's undo records the
// same: UndoPart), plus the document-wide state it changed (styles, list styles, page styles, …)
// and the graphics it added. Steps are rebased by node index: steps on different nodes only move;
// steps on the same paragraphs are merged character by character when each side changed one stretch
// of the text (two people typing in one paragraph, or one splitting it); otherwise the change that
// reached the server first wins.
import type { NodeSnap, SwDoc } from '@lo/sw/inc/doc.ts';
import { SwCharFormat, SwTextFormatColl } from '@lo/sw/inc/format.ts';
import { SwNumFormat, SwNumRule } from '@lo/sw/inc/numrule.ts';
import { SwPageDesc } from '@lo/sw/inc/pagedesc.ts';
import { SwTOXMark, SwTOXType } from '@lo/sw/inc/tox.ts';
import { SwAuthEntry } from '@lo/sw/inc/authfld.ts';
import { SwUserFieldType } from '@lo/sw/source/core/fields/usrfld.ts';
import { SwSetExpFieldType } from '@lo/sw/source/core/fields/expfld.ts';
import { SfxDocumentMetaData } from '@lo/sfx2/source/doc/SfxDocumentMetaData.ts';
import type { SwTextAttr } from '@lo/sw/inc/ndtxt.ts';
import type { SwAttrSet } from '@lo/sw/inc/hintids.ts';
import type { SwAnchoredFly } from '@lo/sw/inc/frmfmt.ts';

// --- the values of the model as JSON ---

/**
 * The model's classes that are plain data, by a name of their own (class names do not survive
 * minification). Styles, index types and bibliography entries are referenced, not copied.
 */
const CLASSES: Record<string, { prototype: object }> = {
  SwNumRule, SwNumFormat, SwPageDesc, SwUserFieldType, SwSetExpFieldType, SfxDocumentMetaData,
};
const CLASS_NAMES = new Map<object, string>(Object.entries(CLASSES).map(([k, v]) => [v.prototype, k]));

/** A value the codec cannot send: the change goes as the whole document instead. */
export class Unshareable extends Error {}

const b64 = (u: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** A model value as JSON. */
export function enc(v: unknown): unknown {
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') throw new Unshareable(typeof v);
    if (typeof v === 'number' && !Number.isFinite(v)) return { $num: String(v) };
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : enc(x)));
  if (v instanceof Uint8Array) return { $u8: b64(v) };
  if (v instanceof Date) return { $date: v.getTime() };
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [enc(k), enc(x)]) };
  if (v instanceof Set) return { $set: [...v].map(enc) };
  if (v instanceof SwTextFormatColl) return { $coll: v.GetName() };
  if (v instanceof SwCharFormat) return { $cfmt: v.GetName() };
  if (v instanceof SwTOXType) return { $tox: [v.m_eType, v.m_aName] };
  if (v instanceof SwAuthEntry) return { $auth: v.m_aAuthFields };
  if (v instanceof SwTOXMark) return { $toxmark: encFields(v, ['m_pType']), type: enc(v.m_pType) };
  const proto = Object.getPrototypeOf(v) as object | null;
  if (proto === Object.prototype || proto === null) return encFields(v as Record<string, unknown>);
  const name = CLASS_NAMES.get(proto as object);
  if (!name) throw new Unshareable((v as object).constructor?.name ?? 'object');
  return { $c: name, f: encFields(v as Record<string, unknown>) };
}

function encFields(o: object, skip: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) if (x !== undefined && !skip.includes(k)) out[k.startsWith('$') ? `$${k}` : k] = enc(x);
  return out;
}

/** A value of enc back in `doc` (styles and index types are looked up by name there). */
export function dec(v: unknown, doc: SwDoc): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => dec(x, doc));
  const o = v as Record<string, unknown>;
  if ('$num' in o) return Number(o.$num);
  if ('$u8' in o) return unb64(o.$u8 as string);
  if ('$date' in o) return new Date(o.$date as number);
  if ('$map' in o) return new Map((o.$map as [unknown, unknown][]).map(([k, x]) => [dec(k, doc), dec(x, doc)]));
  if ('$set' in o) return new Set((o.$set as unknown[]).map((x) => dec(x, doc)));
  if ('$coll' in o) return doc.FindTextFormatCollByName(o.$coll as string) ?? doc.FindTextFormatCollByName('Standard');
  if ('$cfmt' in o) return doc.FindCharFormatByName(o.$cfmt as string) ?? doc.MakeCharFormat(o.$cfmt as string);
  if ('$tox' in o) {
    const [type, name] = o.$tox as [number, string];
    let t = doc.m_pTOXTypes.find((x) => x.m_eType === type && x.m_aName === name);
    if (!t) { t = new SwTOXType(type as SwTOXType['m_eType'], name); doc.m_pTOXTypes.push(t); }
    return t;
  }
  if ('$auth' in o) return new SwAuthEntry(o.$auth as string[]);
  if ('$toxmark' in o) {
    const m = new SwTOXMark(dec(o.type, doc) as SwTOXType);
    Object.assign(m, decFields(o.$toxmark as Record<string, unknown>, doc));
    return m;
  }
  if ('$c' in o) {
    const cls = CLASSES[o.$c as string];
    if (!cls) throw new Unshareable(String(o.$c));
    return Object.assign(Object.create(cls.prototype) as object, decFields(o.f as Record<string, unknown>, doc));
  }
  return decFields(o, doc);
}

function decFields(o: Record<string, unknown>, doc: SwDoc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k.startsWith('$$') ? k.slice(1) : k] = dec(x, doc);
  return out;
}

// --- steps ---

/**
 * Replaces `del` nodes at `at` with `after`. `before` is what was there, when known: a step from
 * another client carries it only when small (it is needed only to merge with a step of ours).
 */
export interface Step { at: number; del: number; before: NodeSnap[] | null; after: NodeSnap[] }

/** A step as it is sent. */
export interface StepJson { at: number; del: number; before?: unknown[]; ins: unknown[] }

/** Steps carry their old nodes up to this size (as JSON characters). */
const BEFORE_LIMIT = 64 * 1024;

export function encStep(s: Step): StepJson {
  const ins = s.after.map(enc);
  if (!s.before) return { at: s.at, del: s.del, ins };
  const before = s.before.map(enc);
  return JSON.stringify(before).length <= BEFORE_LIMIT ? { at: s.at, del: s.del, before, ins } : { at: s.at, del: s.del, ins };
}

export function decStep(j: StepJson, doc: SwDoc): Step {
  return { at: j.at, del: j.del, before: j.before ? (j.before.map((x) => dec(x, doc)) as NodeSnap[]) : null, after: j.ins.map((x) => dec(x, doc)) as NodeSnap[] };
}

/**
 * Joins steps where one replaces exactly what the one before made (typing in a paragraph makes a
 * step per character).
 */
export function compactSteps(steps: Step[]): Step[] {
  const out: Step[] = [];
  for (const s of steps) {
    const p = out[out.length - 1];
    if (p && s.at === p.at && s.del === p.after.length) out[out.length - 1] = { at: p.at, del: p.del, before: p.before, after: s.after };
    else out.push(s);
  }
  return out;
}

/** Where node index `i` goes when `s` is applied (into the step's start when it was replaced). */
export function mapIndex(i: number, s: Step): number {
  if (i >= s.at + s.del) return i + s.after.length - s.del;
  return i >= s.at ? s.at : i;
}

// --- merging text ---

type TextSnap = Extract<NodeSnap, { t: 'text' }>;
interface ParaInfo { coll: TextSnap['coll']; set: SwAttrSet }
/** Paragraphs as one text, their ends as U+2029; hints and objects at offsets in that text. */
interface Flat { text: string; hints: SwTextAttr[]; paras: ParaInfo[]; flys: SwAnchoredFly[] }

const PARA = ' ';

function flatten(nodes: TextSnap[]): Flat {
  let text = '';
  const hints: SwTextAttr[] = [], paras: ParaInfo[] = [], flys: SwAnchoredFly[] = [];
  nodes.forEach((n, i) => {
    if (i) text += PARA;
    const o = text.length;
    for (const h of n.hints) hints.push({ nStart: h.nStart + o, nEnd: h.nEnd + o, aAttrs: h.aAttrs });
    for (const f of n.flys) flys.push({ fmt: f.fmt, nContent: f.nContent + o });
    paras.push({ coll: n.coll, set: n.set });
    text += n.text;
  });
  return { text, hints, paras, flys };
}

function unflatten(f: Flat): TextSnap[] {
  const out: TextSnap[] = [];
  let start = 0;
  f.text.split(PARA).forEach((t, i) => {
    const end = start + t.length;
    const hints = f.hints.filter((h) => h.nStart >= start && h.nEnd <= end && h.nEnd > h.nStart)
      .map((h) => ({ nStart: h.nStart - start, nEnd: h.nEnd - start, aAttrs: h.aAttrs }));
    const flys = f.flys.filter((x) => x.nContent >= start && x.nContent <= end).map((x) => ({ fmt: x.fmt, nContent: x.nContent - start }));
    const p = f.paras[i] ?? f.paras[f.paras.length - 1]!;
    out.push({ t: 'text', text: t, hints, coll: p.coll, set: p.set, flys });
    start = end + 1;
  });
  return out;
}

/** The stretch where `b` differs from `a`: equal for `pre` characters at the start and `suf` at the end. */
function splice(a: string, b: string): { pre: number; suf: number } {
  let pre = 0;
  const max = Math.min(a.length, b.length);
  while (pre < max && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < max - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return { pre, suf };
}

/** The part [from, to) of a flat text, with its hints, the paragraph after each paragraph end, and objects. */
function slice(f: Flat, from: number, to: number): Flat & { firstPara: number } {
  const hints = f.hints.filter((h) => h.nStart < to && h.nEnd > from)
    .map((h) => ({ nStart: Math.max(h.nStart, from) - from, nEnd: Math.min(h.nEnd, to) - from, aAttrs: h.aAttrs }));
  const flys = f.flys.filter((x) => x.nContent >= from && x.nContent < to).map((x) => ({ fmt: x.fmt, nContent: x.nContent - from }));
  const firstPara = [...f.text.slice(0, from)].filter((c) => c === PARA).length;
  const text = f.text.slice(from, to);
  const paras: ParaInfo[] = [];
  let k = firstPara;
  for (const c of text) if (c === PARA) paras.push(f.paras[++k]!);
  return { text, hints, paras, flys, firstPara };
}

/**
 * `r` with [pos, pos + del) replaced by `ins`. Hints across the replaced stretch are cut there, so
 * that the inserted text has its own attributes only.
 */
function applySplice(r: Flat, pos: number, del: number, ins: Flat): Flat {
  const n = ins.text.length, end = pos + del;
  const hints: SwTextAttr[] = [];
  for (const h of r.hints) {
    if (h.nEnd <= pos) { hints.push(h); continue; }
    if (h.nStart >= end) { hints.push({ ...h, nStart: h.nStart - del + n, nEnd: h.nEnd - del + n }); continue; }
    // Across or inside the replaced stretch: what lies outside it stays.
    if (h.nStart < pos) hints.push({ ...h, nEnd: pos });
    if (h.nEnd > end) hints.push({ ...h, nStart: end - del + n, nEnd: h.nEnd - del + n });
  }
  for (const h of ins.hints) hints.push({ ...h, nStart: h.nStart + pos, nEnd: h.nEnd + pos });
  hints.sort((a, b) => a.nStart - b.nStart || a.nEnd - b.nEnd);
  const flys = [
    ...r.flys.filter((x) => x.nContent < pos || x.nContent >= end).map((x) => (x.nContent >= end ? { ...x, nContent: x.nContent - del + n } : x)),
    ...ins.flys.map((x) => ({ ...x, nContent: x.nContent + pos })),
  ];
  // The paragraph ends kept from `r`, then the inserted ones, then those after the stretch.
  const before = [...r.text.slice(0, pos)].filter((c) => c === PARA).length;
  const removed = [...r.text.slice(pos, end)].filter((c) => c === PARA).length;
  const paras = [...r.paras.slice(0, before + 1), ...ins.paras, ...r.paras.slice(before + 1 + removed)];
  return { text: r.text.slice(0, pos) + ins.text + r.text.slice(end), hints, paras, flys };
}

const sameInfo = (a: ParaInfo, b: ParaInfo): boolean => a.coll === b.coll && JSON.stringify(enc(a.set)) === JSON.stringify(enc(b.set));

/**
 * Three-way merge of paragraphs changed on two sides: `mine` and `theirs` made from `base`. Null
 * when the sides changed the same characters. Their text is kept and my stretch is applied to it;
 * a paragraph whose attributes only I changed gets mine.
 */
export function mergeText(base: TextSnap[], mine: TextSnap[], theirs: TextSnap[]): TextSnap[] | null {
  const B = flatten(base), A = flatten(mine), T = flatten(theirs);
  const a = splice(B.text, A.text), t = splice(B.text, T.text);
  const aEnd = B.text.length - a.suf, tEnd = B.text.length - t.suf;
  const aInsert = aEnd <= a.pre, tInsert = tEnd <= t.pre;
  let pos: number;
  if (A.text === B.text) pos = -1; // only attributes changed on my side
  else if (aEnd <= t.pre && !(aInsert && tInsert && a.pre === t.pre)) pos = a.pre;
  else if (a.pre >= tEnd) pos = a.pre + T.text.length - B.text.length;
  else if (aInsert && tInsert && a.pre === t.pre) pos = a.pre + T.text.length - B.text.length; // both insert here: theirs first
  else if (A.text === T.text) return theirs;
  else return null;
  let r = T;
  if (pos >= 0) r = applySplice(T, pos, Math.max(0, aEnd - a.pre), slice(A, a.pre, A.text.length - a.suf));
  // Paragraph attributes: with the same paragraphs on every side, mine where only I changed them.
  if (B.paras.length === A.paras.length && A.paras.length === T.paras.length && r.paras.length === B.paras.length) {
    r = { ...r, paras: r.paras.map((p, i) => (sameInfo(T.paras[i]!, B.paras[i]!) && !sameInfo(A.paras[i]!, B.paras[i]!) ? A.paras[i]! : p)) };
  }
  // Only attributes changed on my side (bold on a word): my changed hints, over their text.
  if (pos < 0) {
    const key = (h: SwTextAttr) => `${h.nStart}:${h.nEnd}:${JSON.stringify(enc(h.aAttrs))}`;
    // Offsets of the base text in theirs.
    const map = (i: number) => (i <= t.pre ? i : i >= tEnd ? i + T.text.length - B.text.length : t.pre);
    const mapHint = (h: SwTextAttr): SwTextAttr => ({ ...h, nStart: map(h.nStart), nEnd: map(h.nEnd) });
    const inB = new Set(B.hints.map(key)), inA = new Set(A.hints.map(key));
    const added = A.hints.filter((h) => !inB.has(key(h))), removed = new Set(B.hints.filter((h) => !inA.has(key(h))).map((h) => key(mapHint(h))));
    if (added.length || removed.size) {
      const keep = r.hints.filter((h) => !removed.has(key(h)));
      r = { ...r, hints: [...keep, ...added.map(mapHint).filter((h) => h.nEnd > h.nStart)].sort((x, y) => x.nStart - y.nStart || x.nEnd - y.nEnd) };
    }
  }
  return unflatten(r);
}

const allText = (s: NodeSnap[]): s is TextSnap[] => s.every((n) => n.t === 'text');

/**
 * Puts two steps made on the same document one after the other: `mine` (not yet confirmed) and
 * `theirs` (confirmed by the server). Returns mine to apply after theirs (null when it is lost to
 * theirs) and theirs to apply after mine. Insertions at the same place put theirs first.
 */
export function transform(mine: Step, theirs: Step): { mine: Step | null; theirs: Step; lost: boolean } {
  const aEnd = mine.at + mine.del, bEnd = theirs.at + theirs.del;
  const da = mine.after.length - mine.del, db = theirs.after.length - theirs.del;
  if (bEnd <= mine.at) return { mine: { ...mine, at: mine.at + db }, theirs, lost: false };
  if (aEnd <= theirs.at) return { mine, theirs: { ...theirs, at: theirs.at + da }, lost: false };
  // The steps touch the same nodes: U = [s, e), the union of their ranges.
  const s = Math.min(mine.at, theirs.at), e = Math.max(aEnd, bEnd);
  // U after theirs: my old nodes around their new ones (my range covers U outside theirs).
  const mineBefore = mine.before!;
  const bU = [...(mine.at < theirs.at ? mineBefore.slice(0, theirs.at - mine.at) : []), ...theirs.after, ...(aEnd > bEnd ? mineBefore.slice(bEnd - mine.at) : [])];
  // U after mine, when their old nodes are known.
  const tb = theirs.before;
  const aU = tb ? [...(theirs.at < mine.at ? tb.slice(0, mine.at - theirs.at) : []), ...mine.after, ...(bEnd > aEnd ? tb.slice(aEnd - theirs.at) : [])] : null;
  if (tb && aU) {
    const baseU: NodeSnap[] = [];
    for (let i = s; i < e; i++) baseU.push(i >= mine.at && i < aEnd ? mineBefore[i - mine.at]! : tb[i - theirs.at]!);
    if (allText(baseU) && allText(aU) && allText(bU)) {
      const m = mergeText(baseU, aU, bU);
      if (m) return { mine: { at: s, del: bU.length, before: bU, after: m }, theirs: { at: s, del: aU.length, before: aU, after: m }, lost: false };
    }
  }
  // Theirs wins: U as they made it, in place of U as I made it.
  return { mine: null, theirs: { at: s, del: e - s + da, before: aU, after: bU }, lost: true };
}
