import { describe, expect, it } from 'vitest';
import { SwDoc } from '../../src/lo/sw/inc/doc.ts';
import { SwWrtShell } from '../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts';
import { ExportODT, ImportODT } from '../../src/lo/sw/source/filter/xml/odt.ts';
import { Point } from '../../src/lo/tools/source/generic/gen.ts';
import type { FontDesc, TextMeasurer } from '../../src/lo/vcl/source/outdev/text.ts';

const mono: TextMeasurer = { GetTextWidth: (_f: FontDesc, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
const ftnTexts = (sh: SwWrtShell, page = 0) => sh.m_pRoot.pages[page]!.frames.filter((f) => f.pArea === 'footnote').map((f) => f.node.GetText());

describe('footnotes', () => {
  it('inserts an anchor and a footnote, numbers them in document order, and undoes as one step', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Second claim');
    sh.InsertFootnote();
    sh.Insert('Note B');
    sh.GotoFootnoteOrAnchor();
    sh.SttDoc();
    sh.Insert('First claim. ');
    sh.InsertFootnote();
    sh.Insert('Note A');
    expect(ftnTexts(sh)).toEqual(['Note A', 'Note B']);
    const body = sh.m_pDoc.GetNodes().FirstTextNode();
    const anchors = sh.m_pRoot.pages[0]!.frames.find((f) => f.node === body)!.lines[0]!.portions.filter((p) => p.kind === 'field');
    expect(anchors.map((p) => p.aExpand)).toEqual(['1', '2']);
    // The footnote's first paragraph starts with its number, text at the 6 mm indent.
    const note = sh.m_pRoot.pages[0]!.frames.find((f) => f.pArea === 'footnote')!;
    expect(note.lines[0]!.portions[0]).toMatchObject({ kind: 'number', aExpand: '1' });
    expect(note.lines[0]!.portions[1]!.nX).toBe(340);
    sh.Undo(); sh.Undo();
    expect(ftnTexts(sh)).toEqual(['Note B']);
    expect(body.GetText()).toBe('First claim. Second claim\u0001');
  });

  it('puts the footnote area above the footer with a separator, and clicks there enter the footnote', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('x');
    sh.InsertFootnote();
    sh.Insert('the note');
    const page = sh.m_pRoot.pages[0]!;
    expect(page.aFootnote!.Top() + page.aFootnote!.Height()).toBe(page.aPrt.Top() + page.aPrt.Height());
    expect(page.aFootnoteSep!.Width()).toBe(Math.round(page.aPrt.Width() / 4));
    sh.SetCursor(new Point(page.aPrt.Left() + 10, page.aPrt.Top() + 10));
    expect(sh.IsInHeaderFooter()).toBe(false);
    sh.SetCursor(new Point(page.aPrt.Left() + 600, page.aFootnote!.Top() + page.aFootnote!.Height() - 20));
    expect(sh.m_pCursor.GetPoint().GetNode().GetText()).toBe('the note');
  });

  it('moves a line to the next page when its footnote does not fit', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    for (let i = 0; i < 61; i++) { if (i) sh.SplitNode(); sh.Insert(`line ${i}`); }
    const lastOnFirst = () => sh.m_pRoot.pages[0]!.frames.filter((f) => !f.pArea).at(-1)!.node.GetText();
    const before = lastOnFirst();
    // Anchor a tall footnote in the last line of page 1.
    const n = sh.m_pRoot.pages[0]!.frames.filter((f) => !f.pArea).at(-1)!.node;
    sh.SelectRange(n, n.Len(), n.Len());
    sh.InsertFootnote();
    for (let i = 0; i < 5; i++) { if (i) sh.SplitNode(); sh.Insert('note line'); }
    expect(lastOnFirst()).not.toBe(before);
    const p2 = sh.m_pRoot.pages[1]!;
    expect(p2.frames.filter((f) => f.pArea === 'footnote')).toHaveLength(5);
  });

  it('round-trips through ODT as text:note', async () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('Body');
    sh.InsertFootnote();
    sh.Insert('Footnote text');
    sh.SplitNode();
    sh.Insert('second paragraph');
    const { doc, lost } = await ImportODT(await ExportODT(sh.m_pDoc));
    expect(lost).toEqual([]);
    const sh2 = new SwWrtShell(doc, mono);
    expect(ftnTexts(sh2)).toEqual(['Footnote text', 'second paragraph']);
    expect(doc.GetNodes().FirstTextNode().GetText()).toBe('Body\u0001');
  });
});

describe('endnotes', () => {
  it('are numbered i, ii and collected on an Endnote page after the text', async () => {
    const { SwDoc } = await import('../../src/lo/sw/inc/doc.ts');
    const { SwWrtShell } = await import('../../src/lo/sw/source/uibase/wrtsh/wrtsh.ts');
    const { ExportODT, ImportODT } = await import('../../src/lo/sw/source/filter/xml/odt.ts');
    const m = { GetTextWidth: (_f: unknown, t: string) => t.length * 100, GetFontMetric: () => ({ ascent: 200, descent: 40 }) };
    const sh = new SwWrtShell(new SwDoc(), m);
    sh.Insert('Body');
    sh.InsertFootnote('', true);
    sh.Insert('First endnote');
    const body = sh.m_pDoc.GetNodes().FirstTextNode();
    sh.SelectRange(body, 1, 1);
    sh.InsertFootnote();
    sh.Insert('A footnote');
    sh.SelectRange(body, body.Len(), body.Len());
    sh.InsertFootnote('', true);
    sh.Insert('Second endnote');
    const root = sh.m_pRoot;
    expect([...root.m_aFootnoteNums.values()]).toEqual(['1', 'i', 'ii']);
    expect(root.pages.length).toBe(2);
    expect(root.pages[1]!.pDesc.m_aName).toBe('Endnote');
    expect(root.pages[1]!.frames.map((f) => f.node.GetText())).toEqual(['First endnote', 'Second endnote']);
    // Only the footnote is at the bottom of the first page.
    expect(root.pages[0]!.frames.filter((f) => f.pArea === 'footnote').map((f) => f.node.GetText())).toEqual(['A footnote']);
    const back = await ImportODT(await ExportODT(sh.m_pDoc));
    expect(back.lost).toEqual([]);
    const sh2 = new SwWrtShell(back.doc, m);
    expect([...sh2.m_pRoot.m_aFootnoteNums.values()]).toEqual(['1', 'i', 'ii']);
  });
});

describe('footnotes with a mark of their own (SwInsFootNoteDlg)', () => {
  const anchors = (sh: SwWrtShell) => sh.m_pRoot.pages[0]!.frames.find((f) => f.node === sh.m_pDoc.GetNodes().FirstTextNode())!.lines[0]!.portions.filter((p) => p.kind === 'field').map((p) => p.aExpand);
  const make = () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('a');
    sh.InsertFootnote();
    sh.Insert('one');
    sh.GotoFootnoteOrAnchor();
    sh.Insert('b');
    sh.InsertFootnote('*');
    sh.Insert('star');
    sh.GotoFootnoteOrAnchor();
    sh.Insert('c');
    sh.InsertFootnote();
    sh.Insert('two');
    sh.GotoFootnoteOrAnchor();
    return sh;
  };

  it('shows the mark at the anchor and in the note, and the automatic numbers skip it', () => {
    const sh = make();
    expect(anchors(sh)).toEqual(['1', '*', '2']);
    const notes = sh.m_pRoot.pages[0]!.frames.filter((f) => f.pArea === 'footnote');
    expect(notes.map((f) => f.lines[0]!.portions[0]!.aExpand)).toEqual(['1', '*', '2']);
  });

  it('keeps a selection when inserting behind it, and can stay at the anchor (bEdit false)', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('word');
    sh.SttDoc();
    sh.Right(true); sh.Right(true);
    sh.InsertFootnote('†', false, false);
    expect(sh.m_pDoc.GetNodes().FirstTextNode().GetText()).toBe('wo\u0001rd');
    expect(sh.m_pCursor.GetPoint().GetContentIndex()).toBe(3);
    expect(sh.HasSelection()).toBe(false);
  });

  it('edits the mark and the kind of the footnote at the cursor, as one undo step', () => {
    const sh = make();
    sh.SttDoc();
    expect(sh.GotoNextFootnoteAnchor()).toBe(true);
    expect(sh.GetCurFootnote()?.numStr).toBeUndefined();
    expect(sh.GotoNextFootnoteAnchor()).toBe(true);
    expect(sh.GetCurFootnote()?.numStr).toBe('*');
    // the first and the last anchor are found by wrapping around
    expect(sh.GotoPrevFootnoteAnchor(true)).toBe(true);
    expect(sh.SetCurFootnote('', false)).toBe(true);
    expect(anchors(sh)).toEqual(['1', '2', '3']);
    sh.Undo();
    expect(anchors(sh)).toEqual(['1', '*', '2']);
    // A footnote made an endnote takes the Endnote paragraph style and moves to the end.
    expect(sh.SetCurFootnote('§', true)).toBe(true);
    const id = sh.GetCurFootnote()!.id;
    const sec = sh.m_pDoc.GetNodes().FindFootnoteSection(id)!;
    expect(sh.m_pDoc.GetNodes().GoNext(sec.GetIndex())!.GetTextColl().GetName()).toBe('Endnote');
    expect(anchors(sh)).toEqual(['1', '§', '2']);
    expect(sh.m_pRoot.m_aEndnotes).toEqual([id]);
    expect(sh.SetCurFootnote('§', true)).toBe(false);
  });

  it('wraps from the last anchor to the first, and a single footnote has no other', () => {
    const sh = new SwWrtShell(new SwDoc(), mono);
    sh.Insert('x');
    sh.InsertFootnote();
    sh.GotoFootnoteOrAnchor();
    sh.Left();
    expect(sh.GetCurFootnote()).not.toBeNull();
    expect(sh.GotoNextFootnoteAnchor(true)).toBe(false);
    expect(sh.GotoPrevFootnoteAnchor(true)).toBe(false);
  });

  it('round-trips the mark through ODT (text:label), DOCX (customMarkFollows) and HTML (sdfixed)', async () => {
    const sh = make();
    const marks = (doc: SwDoc) => {
      const out: (string | undefined)[] = [];
      for (const h of doc.GetNodes().FirstTextNode().m_aHints) if (h.aAttrs.RES_TXTATR_FTN) out.push(h.aAttrs.RES_TXTATR_FTN.numStr);
      return out;
    };
    const noteText = (doc: SwDoc) => {
      const out: string[] = [];
      for (const h of doc.GetNodes().FirstTextNode().m_aHints) {
        const f = h.aAttrs.RES_TXTATR_FTN;
        if (f) { const sec = doc.GetNodes().FindFootnoteSection(f.id)!; out.push(doc.GetNodes().GoNext(sec.GetIndex())!.GetText()); }
      }
      return out;
    };
    const odt = await ExportODT(sh.m_pDoc);
    const { readZip } = await import('../../src/lo/package/source/zipapi/zip.ts');
    expect(new TextDecoder().decode((await readZip(odt)).get('content.xml'))).toContain('<text:note-citation text:label="*">*</text:note-citation>');
    const fromOdt = (await ImportODT(odt)).doc;
    expect(marks(fromOdt)).toEqual([undefined, '*', undefined]);

    const { ExportDOCX } = await import('../../src/lo/sw/source/filter/ww8/docxexport.ts');
    const { ImportDOCX } = await import('../../src/lo/sw/source/writerfilter/dmapper/DomainMapper.ts');
    const docx = await ExportDOCX(sh.m_pDoc);
    const files = await readZip(docx);
    expect(new TextDecoder().decode(files.get('word/document.xml'))).toContain('w:customMarkFollows="1"');
    const fromDocx = (await ImportDOCX(docx)).doc;
    expect(marks(fromDocx)).toEqual([undefined, '*', undefined]);
    expect(fromDocx.GetNodes().FirstTextNode().GetText()).toBe('a\u0001b\u0001c\u0001');
    // the mark Word repeats in the note is not kept as text (the space after it is, as for numbered notes)
    expect(noteText(fromDocx)).toEqual([' one', ' star', ' two']);

    const { ExportHTML } = await import('../../src/lo/sw/source/filter/html/wrthtml.ts');
    const { ImportHTML } = await import('../../src/lo/sw/source/filter/html/swhtml.ts');
    const html = ExportHTML(sh.m_pDoc);
    expect(html).toMatch(/sdfixed><sup>\*<\/sup>/);
    expect(html).toContain('<sup>2</sup>');
    const fromHtml = ImportHTML(html).doc;
    expect(marks(fromHtml)).toEqual([undefined, '*', undefined]);
  });
});
