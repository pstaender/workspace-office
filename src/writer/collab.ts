// Shared editing of a Writer document (not a port): the CollabAdapter of src/shell/collab.ts.
//
// Local edits are recorded as the node ranges SwDoc's undo replaces (m_fnNodesReplaced) and, once
// the operation is done, sent as one change together with the document-wide state it changed
// (styles, list and page styles, page anchored objects, bookmarks, fields, settings, properties)
// and the graphics it added. Others' changes are rebased over the local ones still unconfirmed
// (collabsteps.ts) and applied without undo steps; the local undo history follows them.
import { CollabSession, type CollabAccess, type CollabAdapter, type CollabEntry } from '@shell/collab.ts';
import { snap, type NodeSnap, type SwChangeRange, type SwDoc } from '@lo/sw/inc/doc.ts';
import type { SwNumRule } from '@lo/sw/inc/numrule.ts';
import type { SwPageDesc } from '@lo/sw/inc/pagedesc.ts';
import type { SwFlyFrameFormat } from '@lo/sw/inc/frmfmt.ts';
import type { MarkSnap } from '@lo/sw/source/core/doc/docbm.ts';
import type { SwUserFieldType } from '@lo/sw/source/core/fields/usrfld.ts';
import type { SwSetExpFieldType } from '@lo/sw/source/core/fields/expfld.ts';
import type { SfxDocumentMetaData } from '@lo/sfx2/source/doc/SfxDocumentMetaData.ts';
import type { SwAttrSet } from '@lo/sw/inc/hintids.ts';
import type { FontFamily } from '@lo/sw/inc/doc.ts';
import { compactSteps, dec, decStep, enc, encStep, mapIndex, transform, Unshareable, type Step, type StepJson } from './collabsteps.ts';

/** A local change: its steps (with the nodes they replaced), the state it set, the graphics it added. */
export interface WriterChange {
  steps: Step[];
  state: Record<string, unknown>;
  graphics: Record<string, { mime: string; data: string }>;
  /** The whole document (ODT, base64), when a change could not be sent as steps. */
  reset?: string;
}
interface WriterChangeJson { steps?: StepJson[]; state?: Record<string, unknown>; graphics?: Record<string, { mime: string; data: string }>; reset?: string }

/** Where a user is: the point and mark of their cursor, by node index and offset. */
export interface WriterPresence { node: number; content: number; markNode: number; markContent: number }

/** What the adapter needs from the document's controller. */
export interface CollabHost {
  readonly document: SwDoc;
  /** A remote change was applied: lay out what changed (null: everything) and show it. */
  remoteChanged(ranges: SwChangeRange[] | null): void;
  /** Something the user should know: a change of theirs was lost to another's. */
  collabNotice(kind: 'conflict' | 'reloaded' | 'unshareable'): void;
  /** The document in its own format (ODT), now. */
  exportOdt(doc: SwDoc): Promise<Uint8Array>;
  /** Replaces the document with one read from ODT, keeping the session. */
  replaceDocument(bytes: Uint8Array): Promise<void>;
  /** Opens the shared document again from the server. */
  rejoin(): void;
  /** Peers or the connection changed. */
  peersChanged(): void;
  /** Someone else stopped sharing the document. */
  shareEnded?(): void;
  /** The shared document was renamed. */
  renamed?(name: string): void;
}

const b64 = (u: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The settings of SwDoc kept in step (DocumentSettingManager and the shell's document settings). */
const SETTINGS = [
  'm_bParaSpaceMax', 'm_bParaSpaceMaxAtPages', 'm_bHeaderSpacingBelowLastPara', 'm_bTabOverSpacing', 'm_bTabAtLeftIndentForParagraphsInList',
  'm_bMathBaselineAlignment', 'm_bProtectBookmarks', 'm_bProtectFields', 'm_bTabOverMargin', 'm_bPropLineSpacingShrinksFirstLine',
  'm_nImagePreferredDPI', 'm_bUseUserData', 'm_aFootnoteInfo', 'm_aEndNoteInfo', 'm_aLineNumberInfo',
] as const;

interface StateKey {
  get(doc: SwDoc): unknown;
  set(doc: SwDoc, v: unknown, mapNode: (i: number) => number): void;
  /** Undo would set it back (undo steps keep their own copy): a change from elsewhere ends local undo. */
  undoKeeps?: boolean;
  /** The value has node indices, mapped when a change moves nodes. */
  nodes?: boolean;
}

/**
 * The document-wide state, by key: each is compared after every local operation and sent whole
 * when it changed (the last change to reach the server wins).
 */
const STATE: Record<string, StateKey> = {
  styles: {
    undoKeeps: true,
    get: (doc) => ({
      colls: [...doc.m_aTextFormatColls.values()].map((c) => [c.GetName(), enc(c.m_aSet), c.m_pDerivedFrom?.GetName() ?? null, c.m_pNextTextFormatColl?.GetName() ?? null]),
      chars: [...doc.m_aCharFormats.values()].map((c) => [c.GetName(), enc(c.m_aSet), c.m_pDerivedFrom?.GetName() ?? null]),
      defaults: enc(doc.m_aDefaults),
    }),
    set: (doc, v) => {
      const s = v as { colls: [string, unknown, string | null, string | null][]; chars: [string, unknown, string | null][]; defaults: unknown };
      // The formats are kept (paragraphs and other styles hold them): changed in place, made when new.
      for (const [name] of s.colls) if (!doc.m_aTextFormatColls.has(name)) doc.MakeColl(name, null);
      for (const [name] of s.chars) if (!doc.m_aCharFormats.has(name)) doc.MakeCharFormat(name);
      const colls = new Set(s.colls.map(([n]) => n)), chars = new Set(s.chars.map(([n]) => n));
      for (const [name, set, parent, next] of s.colls) {
        const c = doc.m_aTextFormatColls.get(name)!;
        c.m_aSet = dec(set, doc) as SwAttrSet;
        c.m_pDerivedFrom = parent ? doc.m_aTextFormatColls.get(parent) ?? null : null;
        c.m_pNextTextFormatColl = next ? doc.m_aTextFormatColls.get(next) ?? null : null;
      }
      for (const [name, set, parent] of s.chars) {
        const c = doc.m_aCharFormats.get(name)!;
        c.m_aSet = dec(set, doc) as SwAttrSet;
        c.m_pDerivedFrom = parent ? doc.m_aCharFormats.get(parent) ?? null : null;
      }
      for (const name of [...doc.m_aTextFormatColls.keys()]) if (!colls.has(name)) doc.m_aTextFormatColls.delete(name);
      for (const name of [...doc.m_aCharFormats.keys()]) if (!chars.has(name)) doc.m_aCharFormats.delete(name);
      // The defaults object is shared by every format (m_pDefaults): changed in place.
      for (const k of Object.keys(doc.m_aDefaults)) delete (doc.m_aDefaults as Record<string, unknown>)[k];
      Object.assign(doc.m_aDefaults, dec(s.defaults, doc));
    },
  },
  numRules: {
    undoKeeps: true,
    get: (doc) => enc([...doc.m_aNumRules.values()]),
    set: (doc, v) => { doc.m_aNumRules = new Map((dec(v, doc) as SwNumRule[]).map((r) => [r.msName, r])); },
  },
  pageDescs: {
    get: (doc) => enc([...doc.m_aPageDescs.values()]),
    set: (doc, v) => {
      const descs = dec(v, doc) as SwPageDesc[];
      const names = new Set(descs.map((d) => d.m_aName));
      for (const d of descs) {
        const mine = doc.m_aPageDescs.get(d.m_aName);
        if (mine) Object.assign(mine, d); else doc.m_aPageDescs.set(d.m_aName, d);
      }
      for (const name of [...doc.m_aPageDescs.keys()]) if (!names.has(name) && name !== doc.m_aPageDesc.m_aName) doc.m_aPageDescs.delete(name);
    },
  },
  pageFlys: {
    undoKeeps: true,
    get: (doc) => enc(doc.m_aPageFlys),
    set: (doc, v) => { doc.m_aPageFlys = dec(v, doc) as SwFlyFrameFormat[]; },
  },
  marks: {
    undoKeeps: true,
    nodes: true,
    get: (doc) => enc(doc.m_pMarkManager.Snapshot()),
    set: (doc, v, mapNode) => {
      const marks = (dec(v, doc) as MarkSnap[]).map((m) => ({ ...m, p1: [mapNode(m.p1[0]), m.p1[1]] as [number, number], p2: m.p2 ? [mapNode(m.p2[0]), m.p2[1]] as [number, number] : null }));
      const nodes = doc.GetNodes();
      doc.m_pMarkManager.Restore(marks, (i) => { const n = i < nodes.Count() ? nodes.node(i) : null; return n?.IsTextNode() ? n : null; });
    },
  },
  fields: {
    get: (doc) => ({
      user: enc([...doc.m_aUserFieldTypes.values()]),
      setExp: enc([...doc.m_aSetExpFieldTypes.values()]),
      tox: doc.m_pTOXTypes.map((t) => [t.m_eType, t.m_aName]),
      auth: enc(Object.fromEntries(Object.entries(doc.m_pAuthorityFieldType).filter(([k]) => k !== 'm_pNodes' && k !== 'm_SequArr'))),
    }),
    set: (doc, v) => {
      const f = v as { user: unknown; setExp: unknown; tox: [number, string][]; auth: unknown };
      doc.m_aUserFieldTypes = new Map((dec(f.user, doc) as SwUserFieldType[]).map((t) => [t.m_aName, t]));
      doc.m_aSetExpFieldTypes = new Map((dec(f.setExp, doc) as SwSetExpFieldType[]).map((t) => [t.m_sName, t]));
      for (const t of f.tox) dec({ $tox: t }, doc);
      Object.assign(doc.m_pAuthorityFieldType, dec(f.auth, doc));
      doc.m_pAuthorityFieldType.DelSequenceArray();
    },
  },
  settings: {
    get: (doc) => ({
      ...Object.fromEntries(SETTINGS.map((k) => [k, doc[k]])),
      record: doc.m_pDocumentRedlineManager.m_bRecord,
      fonts: [...doc.m_aFontFamilies],
    }),
    set: (doc, v) => {
      const s = v as Record<string, unknown> & { record: boolean; fonts: [string, FontFamily][] };
      for (const k of SETTINGS) if (k in s) (doc as unknown as Record<string, unknown>)[k] = s[k];
      doc.m_pDocumentRedlineManager.m_bRecord = s.record;
      doc.m_aFontFamilies = new Map(s.fonts);
    },
  },
  docProps: {
    get: (doc) => enc(doc.m_xDocProps),
    set: (doc, v) => { doc.m_xDocProps = dec(v, doc) as SfxDocumentMetaData; },
  },
};

export class WriterCollab implements CollabAdapter<WriterChange> {
  readonly session: CollabSession<WriterChange>;
  private readonly host: CollabHost;
  private doc: SwDoc;
  /** Steps of the operation under way, until it ends (the document's Changed). */
  private steps: Step[] = [];
  /** The state as last sent or received, by key (JSON), to find what an operation changed. */
  private known: Record<string, string> = {};
  /** The graphics the server has. */
  private graphics = new Set<string>();
  /** Applying others' changes: the steps are not ours. */
  private applying = false;
  private flushQueued = false;
  private unsubscribe: () => void = () => {};
  /** A change could not be sent as steps: the whole document is on its way. */
  private resetting = false;

  constructor(host: CollabHost, url: string, version: number, user: string, access?: CollabAccess) {
    this.host = host;
    this.doc = host.document;
    this.session = new CollabSession<WriterChange>(url, version, user, this, access);
    this.attach(host.document);
  }

  /** Follows a document: the open one, or one that replaced it. */
  attach(doc: SwDoc): void {
    this.unsubscribe();
    if (this.doc.m_fnNodesReplaced) this.doc.m_fnNodesReplaced = null;
    this.doc = doc;
    this.steps = [];
    this.known = Object.fromEntries(Object.entries(STATE).map(([k, s]) => [k, this.stateJson(k, s)]));
    this.graphics = new Set(doc.m_aGraphics.keys());
    // Ids made here must not clash with those made elsewhere at the same time.
    doc.m_sIdPrefix = `${this.session.client.slice(0, 6)}-`;
    doc.m_fnNodesReplaced = (at, before, after) => { if (!this.applying) this.steps.push({ at, del: before.length, before, after }); };
    this.unsubscribe = doc.Subscribe(() => this.queueFlush());
  }

  connect(): void { this.session.connect(); }

  close(): void {
    this.flush();
    this.unsubscribe();
    this.doc.m_fnNodesReplaced = null;
    this.session.close();
  }

  private stateJson(key: string, s: StateKey): string {
    try { return JSON.stringify(s.get(this.doc)); } catch (e) {
      if (e instanceof Unshareable) { console.warn(`Shared editing: ${key} cannot be shared`, e); return this.known[key] ?? ''; }
      throw e;
    }
  }

  private queueFlush(): void {
    if (this.applying || this.flushQueued) return;
    this.flushQueued = true;
    // The operation that made the steps has finished when its notification ends.
    queueMicrotask(() => { this.flushQueued = false; this.flush(); });
  }

  /** The local operation is done: what it changed goes to the server as one change. */
  flush(): void {
    const c = this.take();
    if (c) this.session.push(c);
  }

  /** The changes of the operations since the last flush, as one change (null when there are none). */
  private take(): WriterChange | null {
    if (this.applying) return null;
    const steps = compactSteps(this.steps);
    this.steps = [];
    const state: Record<string, unknown> = {};
    for (const [k, s] of Object.entries(STATE)) {
      const j = this.stateJson(k, s);
      if (j !== this.known[k]) { this.known[k] = j; state[k] = JSON.parse(j); }
    }
    const graphics: WriterChange['graphics'] = {};
    for (const [key, g] of this.doc.m_aGraphics) {
      if (this.graphics.has(key)) continue;
      this.graphics.add(key);
      graphics[key] = { mime: g.mime, data: b64(g.data) };
    }
    if (this.resetting) return null;
    if (!steps.length && !Object.keys(state).length && !Object.keys(graphics).length) return null;
    const c: WriterChange = { steps, state, graphics };
    try { this.encode(c); } catch (e) {
      if (!(e instanceof Unshareable)) throw e;
      console.warn('Shared editing: the change is sent as the whole document', e);
      this.sendReset();
      return null;
    }
    return c;
  }

  /** Sends the whole document, for a change the steps cannot carry. */
  private sendReset(): void {
    this.resetting = true;
    // The export reads the document at once: later steps follow it.
    void this.host.exportOdt(this.doc).then((bytes) => {
      this.resetting = false;
      this.session.push({ steps: [], state: {}, graphics: {}, reset: b64(bytes) });
    }, (e) => { this.resetting = false; console.error(e); this.host.collabNotice('unshareable'); });
  }

  // --- CollabAdapter ---

  encode(c: WriterChange): unknown {
    const j: WriterChangeJson = {};
    if (c.steps.length) j.steps = c.steps.map(encStep);
    if (Object.keys(c.state).length) j.state = c.state;
    if (Object.keys(c.graphics).length) j.graphics = c.graphics;
    if (c.reset) j.reset = c.reset;
    return j;
  }

  rebase(remote: CollabEntry[], pending: readonly WriterChange[]): WriterChange[] | Promise<WriterChange[]> {
    // The operation under way is the newest local change.
    const mine = [...pending];
    const last = this.take();
    if (last) mine.push(last);
    const at = remote.findIndex((e) => (e.change as WriterChangeJson).reset);
    if (at >= 0) {
      // Another client sent the whole document: what is not confirmed here is lost.
      const rest = remote.slice(at + 1);
      return this.host.replaceDocument(unb64((remote[at]!.change as WriterChangeJson).reset!)).then(() => {
        if (mine.some((c) => c.steps.length || Object.keys(c.state).length)) this.host.collabNotice('conflict');
        return rest.length ? this.rebase(rest, []) : [];
      });
    }
    return this.applyRemote(remote, mine);
  }

  private applyRemote(remote: CollabEntry[], mine: WriterChange[]): WriterChange[] {
    const doc = this.doc;
    this.applying = true;
    let lost = false, undoKept = false, full = false;
    const changed: [number, number][] = [];
    try {
      for (const e of remote) {
        const j = e.change as WriterChangeJson;
        for (const [key, g] of Object.entries(j.graphics ?? {})) {
          doc.m_aGraphics.set(key, { mime: g.mime, data: unb64(g.data) });
          this.graphics.add(key);
        }
        // Styles before the nodes that use them.
        const state = Object.entries(j.state ?? {});
        const later: [string, unknown][] = [];
        for (const [key, v] of state) {
          const s = STATE[key];
          if (!s) continue;
          // A local change sets it again after this one: ours wins.
          if (mine.some((c) => key in c.state)) continue;
          if (s.nodes) { later.push([key, v]); continue; }
          s.set(doc, v, (i) => i);
          this.known[key] = this.stateJson(key, s);
          if (s.undoKeeps) undoKept = true;
          full = true;
        }
        for (const sj of j.steps ?? []) {
          let theirs = decStep(sj, doc);
          // Over each local step: theirs after it, and it after theirs.
          for (const c of mine) {
            const steps: Step[] = [];
            for (const m of c.steps) {
              const r = transform(m, theirs);
              if (r.mine) steps.push(r.mine);
              lost ||= r.lost;
              theirs = r.theirs;
            }
            c.steps = steps;
            // Bookmarks set by a local change move with the nodes.
            if ('marks' in c.state) c.state.marks = mapMarks(c.state.marks, (i) => mapIndex(i, theirs));
          }
          doc.ReplaceNodes(theirs.at, theirs.del, theirs.after);
          doc.MapUndo(theirs.at, theirs.del, theirs.after.length);
          for (const r of changed) { r[0] = mapIndex(r[0], theirs); r[1] = Math.max(r[0], mapIndex(r[1], theirs)); }
          changed.push([theirs.at, theirs.at + theirs.after.length]);
        }
        // Bookmarks are where the remote document had them: after our steps, where those put them.
        for (const [key, v] of later) {
          const s = STATE[key]!;
          s.set(doc, v, (i) => { for (const c of mine) for (const st of c.steps) i = mapIndex(i, st); return i; });
          this.known[key] = this.stateJson(key, s);
        }
      }
    } finally {
      this.applying = false;
      // What applying them set the document to is not a change of ours.
      this.steps = [];
    }
    if (undoKept) { doc.m_aUndo.length = 0; doc.m_aRedo.length = 0; }
    doc.m_pAuthorityFieldType.DelSequenceArray();
    if (full) doc.m_nFormatVersion++;
    const nodes = doc.GetNodes();
    const ranges: SwChangeRange[] | null = full ? null : changed.map(([s, e]) => ({ prev: s > 0 ? nodes.node(s - 1) : null, next: nodes.node(Math.min(e, nodes.Count() - 1)) }));
    this.host.remoteChanged(ranges);
    if (lost) this.host.collabNotice('conflict');
    return mine.filter((c) => c.steps.length || Object.keys(c.state).length || Object.keys(c.graphics).length || c.reset);
  }

  reload(): void { this.host.collabNotice('reloaded'); this.host.rejoin(); }

  snapshot(): Promise<Uint8Array> { return this.host.exportOdt(this.doc); }

  changed(): void { this.host.peersChanged(); }

  ended(): void { this.close(); this.host.shareEnded?.(); }

  renamed(name: string): void { this.host.renamed?.(name); }

  /** Where this user's cursor is, for the others. */
  setPresence(p: WriterPresence): void { this.session.setPresence(p); }
}

function mapMarks(v: unknown, map: (i: number) => number): unknown {
  return (v as { p1: [number, number]; p2: [number, number] | null }[]).map((m) => ({ ...m, p1: [map(m.p1[0]), m.p1[1]], p2: m.p2 ? [map(m.p2[0]), m.p2[1]] : null }));
}

export { snap, type NodeSnap };
