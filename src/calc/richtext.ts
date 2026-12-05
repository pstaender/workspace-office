// Rich text while a cell is edited: the character attribute runs of the edited text (an edit
// cell's, offsets over the whole text with '\n' between paragraphs), kept through the plain text
// editor's changes, changed by the formatting commands for the editor's selection (ScEditShell),
// and the EditTextObject the input ends with.
import { EditTextObject, type EditCharAttribs, type EditParagraph } from '@lo/editeng/source/editeng/editobj.ts';

/** A run over the edited text. */
export interface TextRun { nStart: number; nEnd: number; aAttribs: EditCharAttribs }

/** The runs of an edit text, over its text with '\n' between the paragraphs. */
export function RunsOf(pEdit: EditTextObject): TextRun[] {
  const out: TextRun[] = [];
  let nOffset = 0;
  for (const p of pEdit.GetParagraphs()) {
    for (const a of p.maCharAttribs) if (a.nEnd > a.nStart) out.push({ nStart: nOffset + a.nStart, nEnd: nOffset + a.nEnd, aAttribs: { ...a.aAttribs } });
    nOffset += p.aText.length + 1;
  }
  return out;
}

/** The edit text of a text with runs (its paragraphs at '\n'). */
export function EditTextOf(rText: string, aRuns: readonly TextRun[]): EditTextObject {
  const aParas: EditParagraph[] = [];
  let nOffset = 0;
  for (const aText of rText.split('\n')) {
    const nEnd = nOffset + aText.length;
    const maCharAttribs = aRuns
      .filter((r) => r.nEnd > nOffset && r.nStart < nEnd)
      .map((r) => ({ nStart: Math.max(r.nStart, nOffset) - nOffset, nEnd: Math.min(r.nEnd, nEnd) - nOffset, aAttribs: { ...r.aAttribs } }));
    aParas.push({ aText, maCharAttribs });
    nOffset = nEnd + 1;
  }
  return new EditTextObject(aParas);
}

/**
 * The runs after the text changed from rOld to rNew (one replaced range, found from the common
 * start and end): runs after it move, runs over it shrink; text typed at a run's end extends the
 * run (the edit engine's expanding attributes), except a URL field's.
 */
export function RemapRuns(aRuns: readonly TextRun[], rOld: string, rNew: string): TextRun[] {
  let nPre = 0;
  const nMax = Math.min(rOld.length, rNew.length);
  while (nPre < nMax && rOld[nPre] === rNew[nPre]) nPre++;
  let nSuf = 0;
  while (nSuf < nMax - nPre && rOld[rOld.length - 1 - nSuf] === rNew[rNew.length - 1 - nSuf]) nSuf++;
  const nOldEnd = rOld.length - nSuf, nNewEnd = rNew.length - nSuf;
  const nDelta = nNewEnd - nOldEnd;
  // a run starting at the replaced text's start keeps it when text was replaced there, not when
  // it was only inserted before the run; a run ending there or within it gets the new text
  const mapStart = (n: number): number => {
    if (n < nPre) return n;
    if (n > nOldEnd) return n + nDelta;
    return n === nPre && nOldEnd > nPre ? nPre : nNewEnd;
  };
  const mapEnd = (n: number, bExpand: boolean): number => {
    if (n < nPre) return n;
    if (n > nOldEnd) return n + nDelta;
    if (n === nPre) return bExpand ? nNewEnd : nPre;
    return nNewEnd;
  };
  const out: TextRun[] = [];
  for (const r of aRuns) {
    const bExpand = r.aAttribs.URL === undefined;
    const nStart = mapStart(r.nStart);
    const nEnd = mapEnd(r.nEnd, bExpand);
    if (nEnd > nStart) out.push({ nStart, nEnd, aAttribs: r.aAttribs });
  }
  return out;
}

/** The attributes in effect at a position (the run covering it; at a run's end, that run's). */
export function AttribsAt(aRuns: readonly TextRun[], nPos: number): EditCharAttribs {
  const a: EditCharAttribs = {};
  for (const r of aRuns) if (r.nStart <= nPos && (nPos < r.nEnd || (nPos === r.nEnd && nPos > r.nStart))) Object.assign(a, r.aAttribs);
  return a;
}

/** Sets attributes on a range: the runs over it are split, the new run goes on top. */
export function ApplyRunAttribs(aRuns: readonly TextRun[], nStart: number, nEnd: number, aSet: EditCharAttribs): TextRun[] {
  if (nEnd <= nStart) return [...aRuns];
  const out: TextRun[] = [];
  for (const r of aRuns) {
    if (r.nEnd <= nStart || r.nStart >= nEnd) { out.push(r); continue; }
    // the parts outside the range keep the run; inside, the run keeps the attributes not set
    if (r.nStart < nStart) out.push({ nStart: r.nStart, nEnd: nStart, aAttribs: r.aAttribs });
    const aRest: EditCharAttribs = { ...r.aAttribs };
    for (const k of Object.keys(aSet) as (keyof EditCharAttribs)[]) delete aRest[k];
    if (Object.keys(aRest).length) out.push({ nStart: Math.max(r.nStart, nStart), nEnd: Math.min(r.nEnd, nEnd), aAttribs: aRest });
    if (r.nEnd > nEnd) out.push({ nStart: nEnd, nEnd: r.nEnd, aAttribs: r.aAttribs });
  }
  out.push({ nStart, nEnd, aAttribs: { ...aSet } });
  return out.sort((a, b) => a.nStart - b.nStart);
}
