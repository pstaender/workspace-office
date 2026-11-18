// SPDX-License-Identifier: MPL-2.0
// @upstream sw/source/core/doc/doccomp.cxx reduced
// SwDoc::CompareDoc (File > Compare Document) and SwDoc::MergeDoc (File > Merge Document). The line comparison (Hash, Compare,
// the shift of boundaries), the comparison of changed lines (LineArrayComparator, FastCommonSubseq)
// and of the text in them (WordArrayComparator, CharArrayComparator, LgstCommonSubseq) are
// statement by statement. Reduced:
// - Upstream hides the documents' tracked deletions while comparing (RedlineFlags::ShowInsert
//   alone moves them out of the text). Here the other document, a copy read for the comparison,
//   loses its deleted text (and its insertions become plain text); in this document the paragraphs
//   are compared without their deleted text and paragraphs deleted entirely are passed over, but a
//   deleted paragraph end does not join two paragraphs into one line.
// - Copies from the other document (CopyRange, CopyWithFlyInFly) go through the insert mode's
//   CopyContext (shellio.ts): bookmarks and objects anchored at a character of a copied part of a
//   paragraph are not copied.
// - There are no RSIDs: two documents never share an RSID root, so the automatic mode compares by
//   word, ignoring pieces of up to 3 characters, and RSIDs are never taken into account.
// - Sections are content sections only; DDE and file link sections do not exist. An index is not a
//   section but the paragraphs that share its RES_PARATR_TOX_ID: they are one line, as upstream's
//   index section (SectionType::ToxContent) is, and are compared by their title alone.
// - Tracked changes are text attributes, so a change cannot stack on deleted text (it is left as it
//   is), and the text of an inserted or deleted table is marked, not the table itself.
// - The comparison is one undo step of its own (the whole document's nodes), not SwUndoCompDoc
//   steps.
// - MergeDoc compares the two original texts (insertions hidden) whole rather than by lines, since
//   a hidden paragraph end joins paragraphs that are lines of their own here; positions are mapped
//   through the flattened texts instead of by node index. A deletion leaves out what a change of
//   this document already covers instead of splitting around it.
import type { SwDoc } from '../../../inc/doc.ts';
import type { SwPaM } from '../../../inc/pam.ts';
import type { SwRedlineData } from '../../../inc/hintids.ts';
import type { SwNode, SwSectionNode, SwStartNode, SwTableNode } from '../../../inc/node.ts';
import type { SwTextAttr, SwTextNode } from '../../../inc/ndtxt.ts';
import { SwNodeType } from '../../../inc/ndtyp.ts';
import { SwPosition } from '../../../inc/pam.ts';
import { RedlineEnd, RedlineStart, type RedlineType, type SwRangeRedline } from './DocumentRedlineManager.ts';
import { RndStdIds } from '../../../inc/frmfmt.ts';
import { dateTimeToText } from '../../../../sfx2/source/doc/SfxDocumentMetaData.ts';
import { CopyContext, InsertStylesAndFieldTypes } from '../../filter/basflt/shellio.ts';

/** SwCompareMode (modcfg.hxx): Tools > Options > Writer > Comparison's mode. */
export const SwCompareMode = { Auto: 0, ByWord: 1, ByChar: 2 } as const;
export type SwCompareMode = (typeof SwCompareMode)[keyof typeof SwCompareMode];

/** SwModuleOptions' comparison settings (GetCompareMode, IsUseRsid, IsIgnorePieces, GetPieceLen). */
export interface SwCompareOptions { eCmpMode: SwCompareMode; bUseRsid: boolean; bIgnorePieces: boolean; nPieceLen: number }
export const DEFAULT_COMPARE_OPTIONS: SwCompareOptions = { eCmpMode: SwCompareMode.Auto, bUseRsid: false, bIgnorePieces: false, nPieceLen: 1 };

/** A paragraph's text as the comparison sees it, without its hidden text; pos[i] is where character i is. */
interface VisibleText { text: string; pos: number[] }

const isDeleted = (d: SwRedlineData | null | undefined): boolean => d?.type === 'Delete';

/**
 * The tracked changes hidden while comparing: CompareDoc shows insertions alone
 * (RedlineFlags::ShowInsert), so deletions are hidden; MergeDoc shows the original
 * (RedlineFlags::ShowDelete), so insertions are hidden.
 */
let s_eHidden: RedlineType = 'Delete';
const isHidden = (d: SwRedlineData | null | undefined): boolean => d?.type === s_eHidden;

/** The paragraph's text with its hidden changes left out. */
function lcl_GetVisible(rNd: SwTextNode): VisibleText {
  const sText = rNd.GetText();
  const pos: number[] = [];
  let text = '';
  const hints = rNd.m_aHints.filter((h) => isHidden(h.aAttrs.RES_TXTATR_REDLINE));
  let k = 0;
  for (let i = 0; i < sText.length; i++) {
    while (k < hints.length && hints[k]!.nEnd <= i) k++;
    if (k < hints.length && hints[k]!.nStart <= i) continue;
    pos.push(i);
    text += sText[i];
  }
  pos.push(sText.length);
  return { text, pos };
}

/** A paragraph hidden entirely, its end too (deleted, or for MergeDoc inserted): it is no line of the comparison. */
function lcl_IsHidden(pNd: SwNode): boolean {
  const n = pNd.GetTextNode();
  return !!n && isHidden(n.m_aSet.RES_PARATR_REDLINE) && !lcl_GetVisible(n).text;
}

/** The documents compared, for the indexes' settings (CompareNode has nodes only). */
let s_aDocs: SwDoc[] = [];

/** The index a paragraph belongs to (an index section's name), or ''. */
const lcl_GetToxId = (pNd: SwNode): string => pNd.GetTextNode()?.m_aSet.RES_PARATR_TOX_ID ?? '';

/** SwTOXBase::GetTitle of a paragraph's index. */
function lcl_GetToxTitle(pNd: SwNode): string {
  const pDoc = s_aDocs.find((d) => d.GetNodes() === pNd.GetNodes());
  return pDoc?.m_aTocSettings.get(lcl_GetToxId(pNd))?.title ?? '';
}

/** The first or (bEnd) last paragraph of the index a paragraph is in: its section's start or end. */
function lcl_GetToxBound(pNd: SwNode, bEnd: boolean): SwNode {
  const sId = lcl_GetToxId(pNd), nodes = pNd.GetNodes();
  for (;;) {
    const i = pNd.GetIndex() + (bEnd ? 1 : -1);
    const pNext = i > 0 && i < nodes.Count() ? nodes.node(i) : null;
    if (!pNext || lcl_GetToxId(pNext) !== sId || pNext.StartOfSectionNode() !== pNd.StartOfSectionNode()) return pNd;
    pNd = pNext;
  }
}

/** A position of a comparison's change: on any node, its offset counting in text nodes only. */
class CmpPosition {
  m_pNode: SwNode;
  m_nContent: number;
  constructor(rNd: SwNode, nContent = 0) { this.m_pNode = rNd; this.m_nContent = nContent; }
  GetNode(): SwNode { return this.m_pNode; }
  GetNodeIndex(): number { return this.m_pNode.GetIndex(); }
  GetContentIndex(): number { return this.m_nContent; }
  SetContent(n: number): void { this.m_nContent = n; }
  Assign(rNd: SwNode, nContent = 0): void { this.m_pNode = rNd; this.m_nContent = nContent; }
  AssignPos(r: CmpPosition): void { this.m_pNode = r.m_pNode; this.m_nContent = r.m_nContent; }
  /** SwPosition::Adjust: to the node `nDelta` further, at its start. */
  Adjust(nDelta: number): void { this.m_pNode = this.m_pNode.GetNodes().node(this.m_pNode.GetIndex() + nDelta); this.m_nContent = 0; }
  Equals(r: CmpPosition): boolean { return this.m_pNode === r.m_pNode && this.m_nContent === r.m_nContent; }
  Compare(r: CmpPosition): number { return this.GetNodeIndex() - r.GetNodeIndex() || this.m_nContent - r.m_nContent; }
}

/** The SwPaM of a change found: one of a CompareData's rings (here arrays, in ring order). */
class CmpPaM {
  m_pPoint: CmpPosition;
  m_pMark: CmpPosition;
  constructor(rPoint: CmpPosition, rMark?: CmpPosition) { this.m_pPoint = rPoint; this.m_pMark = rMark ?? new CmpPosition(rPoint.m_pNode, rPoint.m_nContent); }
  GetPoint(): CmpPosition { return this.m_pPoint; }
  GetMark(): CmpPosition { return this.m_pMark; }
  Start(): CmpPosition { return this.m_pPoint.Compare(this.m_pMark) <= 0 ? this.m_pPoint : this.m_pMark; }
  End(): CmpPosition { return this.m_pPoint.Compare(this.m_pMark) <= 0 ? this.m_pMark : this.m_pPoint; }
}

/** Options set in Tools->Options->Writer->Comparison */
interface CmpOptionsContainer { eCmpMode: SwCompareMode; nIgnoreLen: number; bUseRsid: boolean }
const CmpOptions: CmpOptionsContainer = { eCmpMode: SwCompareMode.Auto, nIgnoreLen: 0, bUseRsid: false };

/** Comparison of sequences: CommonSubseq's view of the two sequences. */
interface ArrayComparator {
  Compare(nIdx1: number, nIdx2: number): boolean;
  GetLen1(): number;
  GetLen2(): number;
}

class SwCompareLine {
  private m_pNode: SwNode;
  constructor(rNd: SwNode) { this.m_pNode = rNd; }

  GetHashValue(): number {
    let nRet = 0;
    switch (this.m_pNode.GetNodeType()) {
      case SwNodeType.Text:
        if (lcl_GetToxId(this.m_pNode)) {
          // An index section.
          const sStr = this.GetText();
          for (let n = 0; n < sStr.length; ++n) nRet = ((nRet << 1) + sStr.charCodeAt(n)) >>> 0;
        } else nRet = SwCompareLine.GetTextNodeHashValue(this.m_pNode.GetTextNode()!, nRet);
        break;

      case SwNodeType.Table: {
        const pEndNd = (this.m_pNode as SwTableNode).EndOfSectionNode();
        const nodes = this.m_pNode.GetNodes();
        for (let aIdx = this.m_pNode.GetIndex(); nodes.node(aIdx) !== pEndNd; ++aIdx) {
          const n = nodes.node(aIdx);
          if (n.IsTextNode()) nRet = SwCompareLine.GetTextNodeHashValue(n, nRet);
        }
        break;
      }

      case SwNodeType.Section: {
        const sStr = this.GetText();
        for (let n = 0; n < sStr.length; ++n) nRet = ((nRet << 1) + sStr.charCodeAt(n)) >>> 0;
        break;
      }

      case SwNodeType.Grf:
      case SwNodeType.Ole:
        // Fixed ID? Should never occur ...
        break;
      default: break;
    }
    return nRet;
  }

  GetEndNode(): SwNode {
    let pNd: SwNode = this.m_pNode;
    switch (this.m_pNode.GetNodeType()) {
      case SwNodeType.Text:
        // An index section.
        if (lcl_GetToxId(this.m_pNode)) pNd = lcl_GetToxBound(this.m_pNode, true);
        break;

      case SwNodeType.Table:
        pNd = (this.m_pNode as SwStartNode).EndOfSectionNode();
        break;

      case SwNodeType.Section: {
        const rSect = (this.m_pNode as SwSectionNode).GetSection();
        if (rSect.m_bProtectFlag) pNd = (this.m_pNode as SwStartNode).EndOfSectionNode();
        break;
      }
      default: break;
    }
    return pNd;
  }

  Compare(rLine: SwCompareLine): boolean { return SwCompareLine.CompareNode(this.m_pNode, rLine.m_pNode); }

  static CompareNode(rDstNd: SwNode, rSrcNd: SwNode): boolean {
    if (rSrcNd.GetNodeType() !== rDstNd.GetNodeType()) return false;

    let bRet = false;

    switch (rDstNd.GetNodeType()) {
      case SwNodeType.Text:
        if (lcl_GetToxId(rSrcNd) || lcl_GetToxId(rDstNd)) {
          // SectionType::ToxContent: the same type of TOX? (Only tables of contents here.)
          bRet = !!lcl_GetToxId(rSrcNd) && !!lcl_GetToxId(rDstNd) && lcl_GetToxTitle(rSrcNd) === lcl_GetToxTitle(rDstNd);
          break;
        }
        // No RSIDs (CompareParRsid).
        bRet = SwCompareLine.CompareTextNd(rDstNd.GetTextNode()!, rSrcNd.GetTextNode()!);
        break;

      case SwNodeType.Table: {
        const rTSrcNd = rSrcNd as SwTableNode, rTDstNd = rDstNd as SwTableNode;

        bRet = (rTSrcNd.EndOfSectionNode().GetIndex() - rTSrcNd.GetIndex()) === (rTDstNd.EndOfSectionNode().GetIndex() - rTDstNd.GetIndex());

        // --> #i107826#: compare actual table content
        if (bRet) bRet = SimpleTableToText(rSrcNd) === SimpleTableToText(rDstNd);
        break;
      }

      case SwNodeType.Section: {
        const rSSrcNd = rSrcNd as SwSectionNode, rSDstNd = rDstNd as SwSectionNode;
        const rSrcSect = rSSrcNd.GetSection(), rDstSect = rSDstNd.GetSection();
        // SectionType::Content, the only type here.
        bRet = rSrcSect.m_bProtectFlag === rDstSect.m_bProtectFlag;
        if (bRet && rSrcSect.m_bProtectFlag) {
          // the only have they both the same size
          bRet = (rSSrcNd.EndOfSectionNode().GetIndex() - rSSrcNd.GetIndex()) === (rSDstNd.EndOfSectionNode().GetIndex() - rSDstNd.GetIndex());
        }
        break;
      }

      case SwNodeType.End:
        bRet = rSrcNd.StartOfSectionNode()!.GetNodeType() === rDstNd.StartOfSectionNode()!.GetNodeType();

        // --> #i107826#: compare actual table content
        if (bRet && rSrcNd.StartOfSectionNode()!.GetNodeType() === SwNodeType.Table) {
          bRet = SwCompareLine.CompareNode(rSrcNd.StartOfSectionNode()!, rDstNd.StartOfSectionNode()!);
        }
        break;

      default: break;
    }
    return bRet;
  }

  GetText(): string {
    let sRet = '';
    switch (this.m_pNode.GetNodeType()) {
      case SwNodeType.Text:
        // An index section: its title, type name and type.
        if (lcl_GetToxId(this.m_pNode)) sRet = 'Section - Node:' + lcl_GetToxTitle(this.m_pNode) + 'Table of Contents' + '0';
        else sRet = lcl_GetVisible(this.m_pNode.GetTextNode()!).text;
        break;

      case SwNodeType.Table:
        sRet = 'Tabelle: ' + SimpleTableToText(this.m_pNode);
        break;

      case SwNodeType.Section: {
        sRet = 'Section - Node:';
        const rSNd = this.m_pNode as SwSectionNode;
        const rSect = rSNd.GetSection();
        if (rSect.m_bProtectFlag) sRet += String(rSNd.EndOfSectionNode().GetIndex() - rSNd.GetIndex());
        break;
      }

      case SwNodeType.Grf:
        sRet = 'Grafik - Node:';
        break;
      case SwNodeType.Ole:
        sRet = 'OLE - Node:';
        break;
      default: break;
    }
    return sRet;
  }

  static GetTextNodeHashValue(rNd: SwTextNode, nVal: number): number {
    const sStr = lcl_GetVisible(rNd).text;
    for (let n = 0; n < sStr.length; ++n) nVal = ((nVal << 1) + sStr.charCodeAt(n)) >>> 0;
    return nVal;
  }

  static CompareTextNd(rDstNd: SwTextNode, rSrcNd: SwTextNode): boolean {
    let bRet = false;
    // Very simple at first
    if (lcl_GetVisible(rDstNd).text === lcl_GetVisible(rSrcNd).text) {
      // The text is the same, but are the "special attributes" (0xFF) also the same?
      bRet = true;
    }
    return bRet;
  }

  ChangesInLine(rLine: SwCompareLine, rpInsRing: CmpPaM[], rpDelRing: CmpPaM[], rCopy: CopyContext): boolean {
    let bRet = false;

    // Only compare textnodes (an index is a section)
    if (SwNodeType.Text === this.m_pNode.GetNodeType() && SwNodeType.Text === rLine.GetNode().GetNodeType()
      && !lcl_GetToxId(this.m_pNode) && !lcl_GetToxId(rLine.GetNode())) {
      const rDstNd = this.m_pNode.GetTextNode()!;
      const rSrcNd = rLine.GetNode().GetTextNode()!;
      // The texts compared are without the deleted text; positions in the paragraphs are mapped back.
      const aDst = lcl_GetVisible(rDstNd), aSrc = lcl_GetVisible(rSrcNd);

      let nLcsLen = 0;

      const nDstLen = aDst.text.length;
      const nSrcLen = aSrc.text.length;

      const nMinLen = Math.min(nDstLen, nSrcLen);
      const nAvgLen = Math.trunc((nDstLen + nSrcLen) / 2);

      const aLcsDst = new Int32Array(nMinLen + 1);
      const aLcsSrc = new Int32Array(nMinLen + 1);

      if (CmpOptions.eCmpMode === SwCompareMode.ByWord) {
        const aTmpLcsDst = new Int32Array(nMinLen + 1);
        const aTmpLcsSrc = new Int32Array(nMinLen + 1);

        const aCmp = new WordArrayComparator(aDst.text, aSrc.text);

        const aSeq = new LgstCommonSubseq(aCmp);

        nLcsLen = aSeq.Find(aTmpLcsDst, aTmpLcsSrc);

        if (CmpOptions.nIgnoreLen) {
          nLcsLen = CommonSubseq.IgnoreIsolatedPieces(aTmpLcsDst, aTmpLcsSrc, aCmp.GetLen1(), aCmp.GetLen2(), nLcsLen, CmpOptions.nIgnoreLen);
        }

        nLcsLen = aCmp.GetCharSequence(aTmpLcsDst, aTmpLcsSrc, aLcsDst, aLcsSrc, nLcsLen);
      } else {
        const aCmp = new CharArrayComparator(aDst.text, aSrc.text);
        const aSeq = new LgstCommonSubseq(aCmp);

        nLcsLen = aSeq.Find(aLcsDst, aLcsSrc);

        if (CmpOptions.nIgnoreLen) {
          nLcsLen = CommonSubseq.IgnoreIsolatedPieces(aLcsDst, aLcsSrc, nDstLen, nSrcLen, nLcsLen, CmpOptions.nIgnoreLen);
        }
      }

      // find the sum of the squares of the continuous substrings
      let nSqSum = 0;
      let nCnt = 1;
      for (let i = 0; i < nLcsLen; i++) {
        if (i !== nLcsLen - 1 && aLcsDst[i]! + 1 === aLcsDst[i + 1] && aLcsSrc[i]! + 1 === aLcsSrc[i + 1]) {
          nCnt++;
        } else {
          nSqSum += nCnt * nCnt;
          nCnt = 1;
        }
      }

      // Don't compare if there aren't enough similarities
      if (nAvgLen >= 8 && nSqSum * 32 < nAvgLen * nAvgLen) {
        return false;
      }

      // Show the differences
      let nSkip = 0;
      for (let i = 0; i <= nLcsLen; i++) {
        const nDstFrom = i ? aLcsDst[i - 1]! + 1 : 0;
        const nDstTo = i === nLcsLen ? nDstLen : aLcsDst[i]!;
        const nSrcFrom = i ? aLcsSrc[i - 1]! + 1 : 0;
        const nSrcTo = i === nLcsLen ? nSrcLen : aLcsSrc[i]!;

        // SwPaM aPam( rDstNd, nDstTo + nSkip ), in the paragraph's own offsets.
        const nPos = aDst.pos[nDstTo]! + nSkip;

        if (nDstFrom < nDstTo) {
          const pTmp = new CmpPaM(new CmpPosition(rDstNd, nPos));
          rpInsRing.push(pTmp);
          pTmp.GetMark().SetContent(aDst.pos[nDstFrom]! + nSkip);
        }

        if (nSrcFrom < nSrcTo) {
          // CopyRange, with the comparison's undo step (no undo of its own).
          const nLen = lcl_CopyText(rCopy, rSrcNd, aSrc.pos[nSrcFrom]!, aSrc.pos[nSrcTo - 1]! + 1, rDstNd, nPos);

          // The copy goes in before the point, which moves behind it.
          const pTmp = new CmpPaM(new CmpPosition(rDstNd, nPos + nLen));
          rpDelRing.push(pTmp);

          pTmp.GetMark().SetContent(nPos);
          nSkip += nLen;

          // The insertion before it ended at the point, which stays in front of the copy here:
          // upstream's correction (pCorr) is not needed.
        }
      }

      bRet = true;
    }

    return bRet;
  }

  GetNode(): SwNode { return this.m_pNode; }
}

function SimpleTableToText(rNode: SwNode): string {
  let sRet = '';
  const pEndNd = (rNode as SwStartNode).EndOfSectionNode();
  const nodes = rNode.GetNodes();
  for (let aIdx = rNode.GetIndex(); nodes.node(aIdx) !== pEndNd; ++aIdx) {
    const n = nodes.node(aIdx);
    if (n.IsTextNode()) {
      if (sRet.length) sRet += '\n';
      sRet += lcl_GetVisible(n).text;
    }
  }
  return sRet;
}

/**
 * CopyRange of [nFrom, nTo) of a paragraph of the other document to nPos in rDstNd: the text with
 * its formatting, but without tracked changes. Returns the length inserted.
 */
function lcl_CopyText(rCopy: CopyContext, rSrcNd: SwTextNode, nFrom: number, nTo: number, rDstNd: SwTextNode, nPos: number): number {
  const { text, hints } = rCopy.SnapText(rSrcNd, nFrom, nTo);
  rCopy.BuildQueued();
  const nLen = text.length;
  if (!nLen) return 0;
  rDstNd.m_Text = rDstNd.m_Text.slice(0, nPos) + text + rDstNd.m_Text.slice(nPos);
  const aHints: SwTextAttr[] = [];
  for (const h of rDstNd.m_aHints) {
    if (h.nEnd <= nPos) aHints.push(h);
    else if (h.nStart >= nPos) aHints.push({ ...h, nStart: h.nStart + nLen, nEnd: h.nEnd + nLen });
    else {
      // The copy splits the attribute: it has the formatting of its own document only.
      aHints.push({ nStart: h.nStart, nEnd: nPos, aAttrs: { ...h.aAttrs } });
      aHints.push({ nStart: nPos + nLen, nEnd: h.nEnd + nLen, aAttrs: { ...h.aAttrs } });
    }
  }
  for (const h of hints) {
    const aAttrs = { ...h.aAttrs };
    delete aAttrs.RES_TXTATR_REDLINE;
    if (Object.keys(aAttrs).length) aHints.push({ nStart: h.nStart + nPos, nEnd: h.nEnd + nPos, aAttrs });
  }
  aHints.sort((a, b) => a.nStart - b.nStart);
  rDstNd.m_aHints = aHints;
  rDstNd.MergePortions();
  for (const i of rDstNd.m_aIndices) if (i.m_nContent >= nPos) i.m_nContent += nLen;
  for (const f of rDstNd.m_aAnchoredFlys) if (f.fmt.m_aAnchor.m_eAnchorId === RndStdIds.FLY_AT_CHAR && f.nContent >= nPos && f.nContent > 0) f.nContent += nLen;
  rDstNd.m_nVersion++;
  return nLen;
}

abstract class CompareData {
  protected m_rDoc: SwDoc;
  private m_pIndex: Int32Array | null = null;
  private m_pChangedFlag: Uint8Array | null = null;

  m_pInsertRing: CmpPaM[] = [];
  m_pDelRing: CmpPaM[] = [];

  private m_aLines: SwCompareLine[] = [];
  private m_bRecordDiff: boolean;
  /** The copies from the other document. */
  m_pCopy: CopyContext | null = null;

  constructor(rD: SwDoc, bRecordDiff: boolean) {
    this.m_rDoc = rD;
    this.m_bRecordDiff = bRecordDiff;
  }

  abstract GetEndOfContent(): SwNode;

  GetDoc(): SwDoc { return this.m_rDoc; }

  // Set non-ambiguous index for a line. Same lines have the same index, even in the other CompareData!
  SetIndex(nLine: number, nIndex: number): void {
    if (!this.m_pIndex) this.m_pIndex = new Int32Array(this.m_aLines.length);
    if (nLine < this.m_aLines.length) this.m_pIndex[nLine] = nIndex;
  }
  GetIndex(nLine: number): number { return nLine < this.m_aLines.length && this.m_pIndex ? this.m_pIndex[nLine]! : 0; }

  // Set/get of a line has changed
  SetChanged(nLine: number, bFlag = true): void {
    if (!this.m_pChangedFlag) this.m_pChangedFlag = new Uint8Array(this.m_aLines.length + 1);
    if (nLine < this.m_aLines.length) this.m_pChangedFlag[nLine] = bFlag ? 1 : 0;
  }
  GetChanged(nLine: number): boolean {
    return !!this.m_pChangedFlag && nLine < this.m_aLines.length && !!this.m_pChangedFlag[nLine];
  }

  GetLineCount(): number { return this.m_aLines.length; }
  GetLine(nLine: number): SwCompareLine { return this.m_aLines[nLine]!; }
  InsertLine(aLine: SwCompareLine): void { this.m_aLines.push(aLine); }

  // Triggers the comparison and creation of two documents
  CompareLines(rData: CompareData): void {
    this.CheckRanges(rData);

    let nDifferent: number;
    {
      const aH = new Hash(this.GetLineCount() + rData.GetLineCount() + 1);
      aH.CalcHashValue(this);
      aH.CalcHashValue(rData);
      nDifferent = aH.GetCount();
    }
    new Compare(nDifferent, this, rData);
  }

  // Display the differences - calls the methods ShowInsert and ShowDelete.
  // These are passed the start and end line number.
  // Displaying the actually content is to be handled by the subclass!
  ShowDiffs(rData: CompareData): number {
    const nLen1 = rData.GetLineCount(), nLen2 = this.GetLineCount();
    let nStt1 = 0, nStt2 = 0;
    let nCnt = 0;

    while (nStt1 < nLen1 || nStt2 < nLen2) {
      if (rData.GetChanged(nStt1) || this.GetChanged(nStt2)) {
        // Find a region of different lines between two pairs of identical
        // lines.
        const nSav1 = nStt1, nSav2 = nStt2;
        while (nStt1 < nLen1 && rData.GetChanged(nStt1)) ++nStt1;
        while (nStt2 < nLen2 && this.GetChanged(nStt2)) ++nStt2;

        if (this.m_bRecordDiff) {
          // Check if there are changed lines (only slightly different) and
          // compare them in detail.
          this.CheckForChangesInLine(rData, nSav1, nStt1, nSav2, nStt2);
        }

        ++nCnt;
      }
      ++nStt1;
      ++nStt2;
    }
    return nCnt;
  }

  // Are there differences?
  HasDiffs(rData: CompareData): boolean {
    let bRet = false;
    const nLen1 = rData.GetLineCount(), nLen2 = this.GetLineCount();
    let nStt1 = 0, nStt2 = 0;

    while (nStt1 < nLen1 || nStt2 < nLen2) {
      if (rData.GetChanged(nStt1) || this.GetChanged(nStt2)) {
        bRet = true;
        break;
      }
      ++nStt1;
      ++nStt2;
    }
    return bRet;
  }

  // Hidden paragraphs (deleted entirely) are passed over, as upstream's hidden redlines are not in the text.
  static NextIdx(pNd: SwNode): number {
    // An index section.
    if (lcl_GetToxId(pNd)) pNd = lcl_GetToxBound(pNd, true);
    else if (pNd.IsStartNode()) {
      if (pNd.IsTableNode()) pNd = (pNd as SwStartNode).EndOfSectionNode();
      else {
        const pSNd = pNd.GetSectionNode();
        if (pSNd && pSNd.GetSection().m_bProtectFlag) pNd = pSNd.EndOfSectionNode();
      }
    }
    const nodes = pNd.GetNodes();
    let nIdx = pNd.GetIndex() + 1;
    while (nIdx < nodes.Count() && lcl_IsHidden(nodes.node(nIdx))) ++nIdx;
    return nIdx;
  }

  static PrevIdx(pNd: SwNode): number {
    // An index section.
    if (lcl_GetToxId(pNd)) pNd = lcl_GetToxBound(pNd, false);
    else if (pNd.IsEndNode()) {
      if (pNd.StartOfSectionNode()!.IsTableNode()) pNd = pNd.StartOfSectionNode()!;
      else {
        const pSNd = pNd.StartOfSectionNode()!.GetSectionNode();
        if (pSNd && pSNd.GetSection().m_bProtectFlag) pNd = pNd.StartOfSectionNode()!;
      }
    }
    const nodes = pNd.GetNodes();
    let nIdx = pNd.GetIndex() - 1;
    while (nIdx > 0 && lcl_IsHidden(nodes.node(nIdx))) --nIdx;
    return nIdx;
  }

  // Truncate beginning and end and add all others to the LinesArray
  private CheckRanges(rData: CompareData): void {
    const rSrcNds = rData.m_rDoc.GetNodes();
    const rDstNds = this.m_rDoc.GetNodes();

    const rSrcEndNd = rData.GetEndOfContent();
    const rDstEndNd = this.GetEndOfContent();

    let nSrcSttIdx = CompareData.NextIdx(rSrcEndNd.StartOfSectionNode()!);
    let nSrcEndIdx = rSrcEndNd.GetIndex();

    let nDstSttIdx = CompareData.NextIdx(rDstEndNd.StartOfSectionNode()!);
    let nDstEndIdx = rDstEndNd.GetIndex();

    while (nSrcSttIdx < nSrcEndIdx && nDstSttIdx < nDstEndIdx) {
      const pSrcNd = rSrcNds.node(nSrcSttIdx);
      const pDstNd = rDstNds.node(nDstSttIdx);
      if (!SwCompareLine.CompareNode(pSrcNd, pDstNd)) break;

      nSrcSttIdx = CompareData.NextIdx(pSrcNd);
      nDstSttIdx = CompareData.NextIdx(pDstNd);
    }

    nSrcEndIdx = CompareData.PrevIdx(rSrcEndNd);
    nDstEndIdx = CompareData.PrevIdx(rDstEndNd);
    while (nSrcSttIdx < nSrcEndIdx && nDstSttIdx < nDstEndIdx) {
      const pSrcNd = rSrcNds.node(nSrcEndIdx);
      const pDstNd = rDstNds.node(nDstEndIdx);
      if (!SwCompareLine.CompareNode(pSrcNd, pDstNd)) break;

      nSrcEndIdx = CompareData.PrevIdx(pSrcNd);
      nDstEndIdx = CompareData.PrevIdx(pDstNd);
    }

    while (nSrcSttIdx <= nSrcEndIdx) {
      const pNd = rSrcNds.node(nSrcSttIdx);
      rData.InsertLine(new SwCompareLine(pNd));
      nSrcSttIdx = CompareData.NextIdx(pNd);
    }

    while (nDstSttIdx <= nDstEndIdx) {
      const pNd = rDstNds.node(nDstSttIdx);
      this.InsertLine(new SwCompareLine(pNd));
      nDstSttIdx = CompareData.NextIdx(pNd);
    }
  }

  ShowInsert(nStt: number, nEnd: number): void {
    const pTmp = new CmpPaM(new CmpPosition(this.GetLine(nEnd - 1).GetEndNode(), 0), new CmpPosition(this.GetLine(nStt).GetNode(), 0));
    this.m_pInsertRing.push(pTmp);

    // #i65201#: These SwPaMs are calculated smaller than needed, see comment below
  }

  ShowDelete(rData: CompareData, nStt: number, nEnd: number, nInsPos: number): void {
    const nodes = this.m_rDoc.GetNodes();
    const nRgStt = rData.GetLine(nStt).GetNode().GetIndex();
    const nRgEnd = rData.GetLine(nEnd - 1).GetEndNode().GetIndex();

    let nOffset = 0;
    let xLine: SwCompareLine | null = null;
    if (nInsPos >= 1) {
      if (this.GetLineCount() === nInsPos) {
        xLine = this.GetLine(nInsPos - 1);
        nOffset = 1;
      } else xLine = this.GetLine(nInsPos);
    }

    let pLineNd: SwNode;
    if (xLine) {
      if (nOffset) pLineNd = xLine.GetEndNode();
      else pLineNd = xLine.GetNode();
    } else {
      pLineNd = this.GetEndOfContent();
      nOffset = 0;
    }

    // SwNodeIndex aInsPos( *pLineNd, nOffset ), aSavePos( aInsPos, -1 ): nodes, which follow insertions.
    const aInsPos = nodes.node(pLineNd.GetIndex() + nOffset);
    let aSavePos = nodes.node(aInsPos.GetIndex() - 1);

    // CopyWithFlyInFly: the nodes with the objects anchored in them, their footnotes and frames.
    this.m_pCopy!.Build(nRgStt, nRgEnd, () => aInsPos.GetIndex());
    aSavePos = nodes.node(aSavePos.GetIndex() + 1);

    // #i65201#: These SwPaMs are calculated when the (old) delete-redlines are hidden,
    // they will be inserted when the delete-redlines are shown again.
    // To avoid unwanted insertions of delete-redlines into these new redlines, what happens
    // especially at the end of the document, I reduce the SwPaM by one node.
    // Before the new redlines are inserted, they have to expand again.
    const pTmp = new CmpPaM(new CmpPosition(nodes.node(aInsPos.GetIndex() - 1), 0), new CmpPosition(aSavePos, 0));
    this.m_pDelRing.push(pTmp);

    if (this.m_pInsertRing.length) {
      const pCorr = this.m_pInsertRing[this.m_pInsertRing.length - 1]!;
      if (pCorr.GetPoint().Equals(pTmp.GetPoint())) {
        const aTmpPos = nodes.node(pTmp.GetMark().GetNodeIndex() - 1);
        pCorr.GetPoint().Assign(aTmpPos);
      }
    }
  }

  CheckForChangesInLine(rData: CompareData, nStt: number, nEnd: number, nThisStt: number, nThisEnd: number): void {
    const aCmp = new LineArrayComparator(this, rData, nThisStt, nThisEnd, nStt, nEnd);

    const nMinLen = Math.min(aCmp.GetLen1(), aCmp.GetLen2());
    const pLcsDst = new Int32Array(nMinLen);
    const pLcsSrc = new Int32Array(nMinLen);

    const subseq = new FastCommonSubseq(aCmp);
    const nLcsLen = subseq.Find(pLcsDst, pLcsSrc);
    for (let i = 0; i <= nLcsLen; i++) {
      // Beginning of inserted lines (inclusive)
      const nDstFrom = i ? pLcsDst[i - 1]! + 1 : 0;
      // End of inserted lines (exclusive)
      const nDstTo = i === nLcsLen ? aCmp.GetLen1() : pLcsDst[i]!;
      // Beginning of deleted lines (inclusive)
      const nSrcFrom = i ? pLcsSrc[i - 1]! + 1 : 0;
      // End of deleted lines (exclusive)
      const nSrcTo = i === nLcsLen ? aCmp.GetLen2() : pLcsSrc[i]!;

      if (i) {
        const aDstLn = this.GetLine(nThisStt + nDstFrom - 1);
        const aSrcLn = rData.GetLine(nStt + nSrcFrom - 1);

        // Show differences in detail for lines that
        // were matched as only slightly different
        if (!aDstLn.ChangesInLine(aSrcLn, this.m_pInsertRing, this.m_pDelRing, this.m_pCopy!)) {
          this.ShowInsert(nThisStt + nDstFrom - 1, nThisStt + nDstFrom);
          this.ShowDelete(rData, nStt + nSrcFrom - 1, nStt + nSrcFrom, nThisStt + nDstFrom);
        }
      }

      // Lines missing from source are inserted
      if (nDstFrom !== nDstTo) {
        this.ShowInsert(nThisStt + nDstFrom, nThisStt + nDstTo);
      }

      // Lines missing from destination are deleted
      if (nSrcFrom !== nSrcTo) {
        this.ShowDelete(rData, nStt + nSrcFrom, nStt + nSrcTo, nThisStt + nDstTo);
      }
    }
  }

  /** #i65201# and #i101009#: a ring's SwPaM expanded again, not ending on a structural end node. */
  private ExpandAgain(pTmp: CmpPaM): void {
    if (pTmp.GetPoint().GetContentIndex() === 0) {
      pTmp.GetPoint().Adjust(1);
    }
    // #i101009#
    // prevent redlines that end on structural end node
    if (this.GetEndOfContent() === pTmp.GetPoint().GetNode()) {
      pTmp.GetPoint().Adjust(-1);
      const pContentNode = pTmp.GetPoint().GetNode().GetTextNode();
      if (pContentNode) pTmp.GetPoint().SetContent(pContentNode.Len());
      // tdf#106218 try to avoid losing a paragraph break here:
      if (pTmp.GetMark().GetContentIndex() === 0) {
        const prev = this.m_rDoc.GetNodes().node(pTmp.GetMark().GetNodeIndex() - 1);
        if (prev.IsTextNode()) pTmp.GetMark().Assign(prev, prev.Len());
      }
    }
  }

  SetRedlinesToDoc(bUseDocInfo: boolean): void {
    const rRedl = this.m_rDoc.m_pDocumentRedlineManager;

    // get the Author / TimeStamp from the "other" document info
    let sAuthor = rRedl.m_sAuthor;
    let sTimeStamp = rRedl.NewData('Insert').date;
    const xDocProps = this.m_rDoc.m_xDocProps;
    if (bUseDocInfo) {
      const aTmp = 1 === xDocProps.getEditingCycles() ? xDocProps.getAuthor() : xDocProps.getModifiedBy();
      const uDT = dateTimeToText(1 === xDocProps.getEditingCycles() ? xDocProps.getCreationDate() : xDocProps.getModificationDate());

      if (aTmp) {
        sAuthor = aTmp;
        if (uDT) sTimeStamp = uDT.replace(/\.\d+/, '');
      }
    }

    if (this.m_pDelRing.length) {
      const aRedlnData: SwRedlineData = { type: 'Delete', author: sAuthor, date: sTimeStamp };
      for (const pTmp of this.m_pDelRing) {
        // #i65201#: Expand again, see comment above.
        this.ExpandAgain(pTmp);

        lcl_DeleteRedline(this.m_rDoc, pTmp);
        lcl_AppendRedline(this.m_rDoc, pTmp, aRedlnData);
      }
    }

    const ring = this.m_pInsertRing;
    if (!ring.length) return;

    for (const pTmp of ring) this.ExpandAgain(pTmp);
    const aRedlnData: SwRedlineData = { type: 'Insert', author: sAuthor, date: sTimeStamp };

    // combine consecutive
    let i = 0;
    if (ring.length > 1) {
      do {
        const pTmp = ring[i]!, pNext = ring[(i + 1) % ring.length]!;
        const rSttEnd = pTmp.End(), rEndStt = pNext.Start();
        const pCNd = rSttEnd.GetNode().GetTextNode();
        if (rSttEnd.Equals(rEndStt) ||
          (!rEndStt.GetContentIndex() &&
            rEndStt.GetNodeIndex() - 1 === rSttEnd.GetNodeIndex() &&
            pCNd && rSttEnd.GetContentIndex() === pCNd.Len())) {
          if ((i + 1) % ring.length === 0) {
            // are consecutive, so combine
            rEndStt.AssignPos(pTmp.Start());
            ring.splice(i, 1);
            i = 0;
          } else {
            // are consecutive, so combine
            rSttEnd.AssignPos(pNext.End());
            ring.splice(i + 1, 1);
          }
        } else i = (i + 1) % ring.length;
      } while (i !== 0);
    }

    for (const pTmp of ring) lcl_AppendRedline(this.m_rDoc, pTmp, aRedlnData);
  }
}

class CompareMainText extends CompareData {
  GetEndOfContent(): SwNode { return this.m_rDoc.GetNodes().GetEndOfContent(); }
}

class CompareFrameFormatText extends CompareData {
  private m_rIndex: SwStartNode;
  constructor(rD: SwDoc, rIndex: SwStartNode) {
    super(rD, true /*bRecordDiff*/);
    this.m_rIndex = rIndex;
  }
  GetEndOfContent(): SwNode { return this.m_rIndex.EndOfSectionNode(); }
}

/** The text pieces and paragraph ends from a ring's SwPaM's start to its end. */
function lcl_ForEachInRange(rDoc: SwDoc, pPaM: CmpPaM, f: (n: SwTextNode, nStart: number, nEnd: number, bMark: boolean) => void): void {
  const nodes = rDoc.GetNodes();
  const pStt = pPaM.Start(), pEnd = pPaM.End();
  for (let i = pStt.GetNodeIndex(); i <= pEnd.GetNodeIndex(); i++) {
    const n = nodes.node(i).GetTextNode();
    if (!n) continue;
    const nStart = n === pStt.GetNode() ? Math.min(pStt.GetContentIndex(), n.Len()) : 0;
    const nEnd = n === pEnd.GetNode() ? Math.min(pEnd.GetContentIndex(), n.Len()) : n.Len();
    f(n, nStart, nEnd, i < pEnd.GetNodeIndex());
  }
}

/** DocumentRedlineManager::DeleteRedline( rPam, false, RedlineType::Any ): the changes in the range go. */
function lcl_DeleteRedline(rDoc: SwDoc, pPaM: CmpPaM): void {
  lcl_ForEachInRange(rDoc, pPaM, (n, nStart, nEnd, bMark) => {
    if (nEnd > nStart) n.ResetAttr(nStart, nEnd, ['RES_TXTATR_REDLINE']);
    if (bMark) delete n.m_aSet.RES_PARATR_REDLINE;
    n.m_nVersion++;
  });
}

/**
 * DocumentRedlineManager::AppendRedline( new SwRangeRedline( rData, rPam ), true ): the text and
 * paragraph ends in the range are marked; what is already marked deleted stays deleted.
 */
function lcl_AppendRedline(rDoc: SwDoc, pPaM: CmpPaM, rData: SwRedlineData, bKeepAll = false): boolean {
  // bKeepAll: SaveMergeRedline::InsertRedline's splitting, which leaves out what any change covers.
  const keep = (d: SwRedlineData | null | undefined) => (bKeepAll ? !!d : isDeleted(d));
  let bRet = false;
  lcl_ForEachInRange(rDoc, pPaM, (n, nStart, nEnd, bMark) => {
    const cuts = new Set([nStart, nEnd]);
    for (const h of n.m_aHints) {
      if (h.nStart > nStart && h.nStart < nEnd) cuts.add(h.nStart);
      if (h.nEnd > nStart && h.nEnd < nEnd) cuts.add(h.nEnd);
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    for (let k = 0; k + 1 < sorted.length; k++) {
      const from = sorted[k]!, to = sorted[k + 1]!;
      if (from < to && !keep(n.GetCharAttrAt('RES_TXTATR_REDLINE', from))) { n.SetAttr(from, to, { RES_TXTATR_REDLINE: rData }); bRet = true; }
    }
    if (bMark && !keep(n.m_aSet.RES_PARATR_REDLINE)) { n.m_aSet.RES_PARATR_REDLINE = rData; bRet = true; }
    n.m_nVersion++;
  });
  return bRet;
}

class Hash {
  private m_pHashArr: Int32Array | null = null;
  private m_pDataArr: { nNext: number; nHash: number; aLine: SwCompareLine | null }[];
  private m_nCount: number;
  private m_nPrime: number;

  constructor(nSize: number) {
    this.m_nCount = 1;

    const primes = [
      509,
      1021,
      2039,
      4093,
      8191,
      16381,
      32749,
      65521,
      131071,
      262139,
      524287,
      1048573,
      2097143,
      4194301,
      8388593,
      16777213,
      33554393,
      67108859, /* Preposterously large . . . */
      134217689,
      268435399,
      536870909,
      1073741789,
      2147483647,
      0,
    ];
    let i: number;

    this.m_pDataArr = Array.from({ length: nSize }, () => ({ nNext: 0, nHash: 0, aLine: null }));
    this.m_pDataArr[0]!.nNext = 0;
    this.m_pDataArr[0]!.nHash = 0;
    this.m_nPrime = primes[0]!;

    for (i = 0; primes[i]! < Math.trunc(nSize / 3); i++) {
      if (!primes[i]) {
        this.m_pHashArr = null;
        return;
      }
    }
    this.m_nPrime = primes[i]!;
    this.m_pHashArr = new Int32Array(this.m_nPrime);
  }

  CalcHashValue(rData: CompareData): void {
    if (!this.m_pHashArr) return;

    for (let n = 0; n < rData.GetLineCount(); ++n) {
      const aLine = rData.GetLine(n);
      const nH = aLine.GetHashValue();

      const nFound = nH % this.m_nPrime;
      let i: number;
      for (i = this.m_pHashArr[nFound]!; ; i = this.m_pDataArr[i]!.nNext) {
        if (!i) {
          i = this.m_nCount++;
          this.m_pDataArr[i]!.nNext = this.m_pHashArr[nFound]!;
          this.m_pDataArr[i]!.nHash = nH;
          this.m_pDataArr[i]!.aLine = aLine;
          this.m_pHashArr[nFound] = i;
          break;
        } else if (this.m_pDataArr[i]!.nHash === nH && this.m_pDataArr[i]!.aLine!.Compare(aLine)) break;
      }

      rData.SetIndex(n, i);
    }
  }

  GetCount(): number { return this.m_nCount; }
}

class MovedData {
  private m_pIndex: Int32Array | null = null;
  private m_pLineNum: Int32Array | null = null;
  private m_nCount = 0;

  constructor(rData: CompareData, pDiscard: Int8Array) {
    const nLen = rData.GetLineCount();
    let n: number;

    for (n = 0; n < nLen; ++n) {
      if (pDiscard[n]) rData.SetChanged(n);
      else ++this.m_nCount;
    }

    if (this.m_nCount) {
      this.m_pIndex = new Int32Array(this.m_nCount);
      this.m_pLineNum = new Int32Array(this.m_nCount);

      for (n = 0, this.m_nCount = 0; n < nLen; ++n) {
        if (!pDiscard[n]) {
          this.m_pIndex[this.m_nCount] = rData.GetIndex(n);
          this.m_pLineNum[this.m_nCount++] = n;
        }
      }
    }
  }

  GetIndex(n: number): number { return this.m_pIndex![n]!; }
  GetLineNum(n: number): number { return this.m_pLineNum![n]!; }
  GetCount(): number { return this.m_nCount; }
}

/** Look for the moved lines */
class CompareSequence {
  private m_rData1: CompareData;
  private m_rData2: CompareData;
  private m_rMoved1: MovedData;
  private m_rMoved2: MovedData;
  private m_pMemory: Float64Array;
  /** m_pFDiag and m_pBDiag: offsets into m_pMemory, indexed by diagonals that may be negative. */
  private m_nFDiag: number;
  private m_nBDiag: number;

  constructor(rD1: CompareData, rD2: CompareData, rMD1: MovedData, rMD2: MovedData) {
    this.m_rData1 = rD1;
    this.m_rData2 = rD2;
    this.m_rMoved1 = rMD1;
    this.m_rMoved2 = rMD2;
    const nSize = rMD1.GetCount() + rMD2.GetCount() + 3;
    this.m_pMemory = new Float64Array(nSize * 2);
    this.m_nFDiag = rMD2.GetCount() + 1;
    this.m_nBDiag = nSize + rMD2.GetCount() + 1;

    this.Compare(0, rMD1.GetCount(), 0, rMD2.GetCount());
  }

  private FDiag(d: number): number { return this.m_pMemory[this.m_nFDiag + d]!; }
  private SetFDiag(d: number, v: number): void { this.m_pMemory[this.m_nFDiag + d] = v; }
  private BDiag(d: number): number { return this.m_pMemory[this.m_nBDiag + d]!; }
  private SetBDiag(d: number, v: number): void { this.m_pMemory[this.m_nBDiag + d] = v; }

  private Compare(nStt1: number, nEnd1: number, nStt2: number, nEnd2: number): void {
    /* Slide down the bottom initial diagonal. */
    while (nStt1 < nEnd1 && nStt2 < nEnd2 && this.m_rMoved1.GetIndex(nStt1) === this.m_rMoved2.GetIndex(nStt2)) {
      ++nStt1;
      ++nStt2;
    }

    /* Slide up the top initial diagonal. */
    while (nEnd1 > nStt1 && nEnd2 > nStt2 && this.m_rMoved1.GetIndex(nEnd1 - 1) === this.m_rMoved2.GetIndex(nEnd2 - 1)) {
      --nEnd1;
      --nEnd2;
    }

    /* Handle simple cases. */
    if (nStt1 === nEnd1) {
      while (nStt2 < nEnd2) this.m_rData2.SetChanged(this.m_rMoved2.GetLineNum(nStt2++));
    } else if (nStt2 === nEnd2) {
      while (nStt1 < nEnd1) this.m_rData1.SetChanged(this.m_rMoved1.GetLineNum(nStt1++));
    } else {
      /* Find a point of correspondence in the middle of the files.  */
      const c = { value: 0 };
      const d = this.CheckDiag(nStt1, nEnd1, nStt2, nEnd2, c);
      const b = this.BDiag(d);

      if (1 !== c.value) {
        /* Use that point to split this problem into two subproblems.  */
        this.Compare(nStt1, b, nStt2, b - d);
        /* This used to use f instead of b,
           but that is incorrect!
           It is not necessarily the case that diagonal d
           has a snake from b to f.  */
        this.Compare(b, nEnd1, b - d, nEnd2);
      }
    }
  }

  private CheckDiag(nStt1: number, nEnd1: number, nStt2: number, nEnd2: number, pCost: { value: number }): number {
    const dmin = nStt1 - nEnd2; /* Minimum valid diagonal. */
    const dmax = nEnd1 - nStt2; /* Maximum valid diagonal. */
    const fmid = nStt1 - nStt2; /* Center diagonal of top-down search. */
    const bmid = nEnd1 - nEnd2; /* Center diagonal of bottom-up search. */

    let fmin = fmid, fmax = fmid; /* Limits of top-down search. */
    let bmin = bmid, bmax = bmid; /* Limits of bottom-up search. */

    let c: number; /* Cost. */
    const odd = (fmid - bmid) & 1; /* True if southeast corner is on an odd
                     diagonal with respect to the northwest. */

    this.SetFDiag(fmid, nStt1);
    this.SetBDiag(bmid, nEnd1);

    for (c = 1; ; ++c) {
      let d: number; /* Active diagonal. */

      /* Extend the top-down search by an edit step in each diagonal. */
      if (fmin > dmin) this.SetFDiag(--fmin - 1, -1);
      else ++fmin;
      if (fmax < dmax) this.SetFDiag(++fmax + 1, -1);
      else --fmax;
      for (d = fmax; d >= fmin; d -= 2) {
        let x: number;
        const tlo = this.FDiag(d - 1), thi = this.FDiag(d + 1);

        if (tlo >= thi) x = tlo + 1;
        else x = thi;
        let y = x - d;
        while (x >= 0 && x < nEnd1 && y >= 0 && y < nEnd2 && this.m_rMoved1.GetIndex(x) === this.m_rMoved2.GetIndex(y)) {
          ++x;
          ++y;
        }
        this.SetFDiag(d, x);
        if (odd && bmin <= d && d <= bmax && this.BDiag(d) <= this.FDiag(d)) {
          pCost.value = 2 * c - 1;
          return d;
        }
      }

      /* Similar extend the bottom-up search. */
      if (bmin > dmin) this.SetBDiag(--bmin - 1, 2147483647);
      else ++bmin;
      if (bmax < dmax) this.SetBDiag(++bmax + 1, 2147483647);
      else --bmax;
      for (d = bmax; d >= bmin; d -= 2) {
        let x: number;
        const tlo = this.BDiag(d - 1), thi = this.BDiag(d + 1);

        if (tlo < thi) x = tlo;
        else x = thi - 1;
        let y = x - d;
        while (x > nStt1 && y > nStt2 && this.m_rMoved1.GetIndex(x - 1) === this.m_rMoved2.GetIndex(y - 1)) {
          --x;
          --y;
        }
        this.SetBDiag(d, x);
        if (!odd && fmin <= d && d <= fmax && this.BDiag(d) <= this.FDiag(d)) {
          pCost.value = 2 * c;
          return d;
        }
      }
    }
  }
}

class Compare {
  constructor(nDiff: number, rData1: CompareData, rData2: CompareData) {
    let pMD1: MovedData, pMD2: MovedData;
    // Look for the differing lines
    {
      const pDiscard1 = new Int8Array(rData1.GetLineCount());
      const pDiscard2 = new Int8Array(rData2.GetLineCount());

      const pCount1 = new Int32Array(nDiff);
      const pCount2 = new Int32Array(nDiff);

      // find indices in CompareData which have been assigned multiple times
      Compare.CountDifference(rData1, pCount1);
      Compare.CountDifference(rData2, pCount2);

      // All which occur only once now have either been inserted or deleted.
      // All which are also contained in the other one have been moved.
      Compare.SetDiscard(rData1, pDiscard1, pCount2);
      Compare.SetDiscard(rData2, pDiscard2, pCount1);

      Compare.CheckDiscard(rData1.GetLineCount(), pDiscard1);
      Compare.CheckDiscard(rData2.GetLineCount(), pDiscard2);

      pMD1 = new MovedData(rData1, pDiscard1);
      pMD2 = new MovedData(rData2, pDiscard2);
    }

    new CompareSequence(rData1, rData2, pMD1, pMD2);

    Compare.ShiftBoundaries(rData1, rData2);
  }

  private static CountDifference(rData: CompareData, pCounts: Int32Array): void {
    const nLen = rData.GetLineCount();
    for (let n = 0; n < nLen; ++n) {
      const nIdx = rData.GetIndex(n);
      ++pCounts[nIdx]!;
    }
  }

  private static SetDiscard(rData: CompareData, pDiscard: Int8Array, pCounts: Int32Array): void {
    const nLen = rData.GetLineCount();

    // calculate Max with respect to the line count
    let nMax = 5;

    for (let n = Math.trunc(nLen / 64); (n = n >>> 2) > 0;) nMax <<= 1;

    for (let n = 0; n < nLen; ++n) {
      let nIdx = rData.GetIndex(n);
      if (nIdx) {
        nIdx = pCounts[nIdx]!;
        pDiscard[n] = !nIdx ? 1 : nIdx > nMax ? 2 : 0;
      } else pDiscard[n] = 0;
    }
  }

  private static CheckDiscard(nLen: number, pDiscard: Int8Array): void {
    for (let n = 0; n < nLen; ++n) {
      if (2 === pDiscard[n]) pDiscard[n] = 0;
      else if (pDiscard[n]) {
        let j: number;
        let provisional = 0;

        /* Find end of this run of discardable lines.
            Count how many are provisionally discardable.  */
        for (j = n; j < nLen; j++) {
          if (!pDiscard[j]) break;
          if (2 === pDiscard[j]) ++provisional;
        }

        /* Cancel provisional discards at end, and shrink the run.  */
        while (j > n && 2 === pDiscard[j - 1]) {
          pDiscard[--j] = 0;
          --provisional;
        }

        /* Now we have the length of a run of discardable lines
           whose first and last are not provisional.  */
        const length = j - n;

        /* If 1/4 of the lines in the run are provisional,
           cancel discarding of all provisional lines in the run.  */
        if (provisional * 4 > length) {
          while (j > n) if (pDiscard[--j] === 2) pDiscard[j] = 0;
        } else {
          let consec: number;
          let minimum = 1;
          let tem = Math.trunc(length / 4);

          /* MINIMUM is approximate square root of LENGTH/4.
             A subrun of two or more provisionals can stand
             when LENGTH is at least 16.
             A subrun of 4 or more can stand when LENGTH >= 64.  */
          while ((tem = tem >>> 2) > 0) minimum *= 2;
          minimum++;

          /* Cancel any subrun of MINIMUM or more provisionals
             within the larger run.  */
          for (j = 0, consec = 0; j < length; j++) {
            if (pDiscard[n + j] !== 2) consec = 0;
            else if (minimum === ++consec) /* Back up to start of subrun, to cancel it all.  */ j -= consec;
            else if (minimum < consec) pDiscard[n + j] = 0;
          }

          /* Scan from beginning of run
             until we find 3 or more nonprovisionals in a row
             or until the first nonprovisional at least 8 lines in.
             Until that point, cancel any provisionals.  */
          for (j = 0, consec = 0; j < length; j++) {
            if (j >= 8 && pDiscard[n + j] === 1) break;
            if (pDiscard[n + j] === 2) {
              consec = 0;
              pDiscard[n + j] = 0;
            } else if (pDiscard[n + j] === 0) consec = 0;
            else consec++;
            if (consec === 3) break;
          }

          /* I advances to the last line of the run.  */
          n += length - 1;

          /* Same thing, from end.  */
          for (j = 0, consec = 0; j < length; j++) {
            if (j >= 8 && pDiscard[n - j] === 1) break;
            if (pDiscard[n - j] === 2) {
              consec = 0;
              pDiscard[n - j] = 0;
            } else if (pDiscard[n - j] === 0) consec = 0;
            else consec++;
            if (consec === 3) break;
          }
        }
      }
    }
  }

  private static ShiftBoundaries(rData1: CompareData, rData2: CompareData): void {
    lcl_ShiftBoundariesOneway(rData1, rData2);
    lcl_ShiftBoundariesOneway(rData2, rData1);
  }
}

function lcl_ShiftBoundariesOneway(pData: CompareData, pOtherData: CompareData): void {
  let i = 0;
  let j = 0;
  const i_end = pData.GetLineCount();
  let preceding = Number.MAX_SAFE_INTEGER;
  let other_preceding = Number.MAX_SAFE_INTEGER;

  while (true) {
    /* Scan forwards to find beginning of another run of changes.
       Also keep track of the corresponding point in the other file.  */

    while (i < i_end && !pData.GetChanged(i)) {
      while (pOtherData.GetChanged(j++)) {
        /* Non-corresponding lines in the other file
           will count as the preceding batch of changes.  */
        other_preceding = j;
      }
      i++;
    }

    if (i === i_end) break;

    let start = i;
    const other_start = j;

    while (true) {
      /* Now find the end of this run of changes.  */

      while (pData.GetChanged(++i));

      /* If the first changed line matches the following unchanged one,
         and this run does not follow right after a previous run,
         and there are no lines deleted from the other file here,
         then classify the first changed line as unchanged
         and the following line as changed in its place.  */

      /* You might ask, how could this run follow right after another?
         Only because the previous run was shifted here.  */

      if (i !== i_end &&
        pData.GetIndex(start) === pData.GetIndex(i) &&
        !pOtherData.GetChanged(j) &&
        start !== preceding && other_start !== other_preceding) {
        pData.SetChanged(start++, false);
        pData.SetChanged(i);
        /* Since one line-that-matches is now before this run
           instead of after, we must advance in the other file
           to keep in sync.  */
        ++j;
      } else break;
    }

    preceding = i;
    other_preceding = j;
  }
}

/// Consider two lines equal if similar enough (e.g. look like different
/// versions of the same paragraph)
class LineArrayComparator implements ArrayComparator {
  private m_nLen1: number;
  private m_nLen2: number;
  private m_rData1: CompareData;
  private m_rData2: CompareData;
  private m_nFirst1: number;
  private m_nFirst2: number;

  constructor(rD1: CompareData, rD2: CompareData, nStt1: number, nEnd1: number, nStt2: number, nEnd2: number) {
    this.m_rData1 = rD1;
    this.m_rData2 = rD2;
    this.m_nFirst1 = nStt1;
    this.m_nFirst2 = nStt2;
    this.m_nLen1 = nEnd1 - nStt1;
    this.m_nLen2 = nEnd2 - nStt2;
  }

  GetLen1(): number { return this.m_nLen1; }
  GetLen2(): number { return this.m_nLen2; }

  Compare(nIdx1: number, nIdx2: number): boolean {
    if (nIdx1 < 0 || nIdx2 < 0 || nIdx1 >= this.m_nLen1 || nIdx2 >= this.m_nLen2) {
      // OSL_ENSURE( false, "Index out of range!" );
      return false;
    }

    const pTextNd1 = this.m_rData1.GetLine(this.m_nFirst1 + nIdx1).GetNode().GetTextNode();
    const pTextNd2 = this.m_rData2.GetLine(this.m_nFirst2 + nIdx2).GetNode().GetTextNode();

    // No RSIDs (CompareParRsid). An index is a section.
    if (!pTextNd1 || !pTextNd2 || lcl_GetToxId(pTextNd1) || lcl_GetToxId(pTextNd2)) {
      return false;
    }

    const sText1 = lcl_GetVisible(pTextNd1).text, sText2 = lcl_GetVisible(pTextNd2).text;
    const nPar1Len = sText1.length;
    const nPar2Len = sText2.length;

    if (Math.min(nPar1Len, nPar2Len) * 3 < Math.max(nPar1Len, nPar2Len)) {
      return false;
    }

    let nBorderLen = Math.trunc((nPar1Len + nPar2Len) / 16);

    if (nBorderLen < 3) {
      nBorderLen = Math.min(3, Math.min(nPar1Len, nPar2Len));
    }

    // unsigned arithmetic
    const aHashes = new Set<number>();
    let nHash = 0;
    const nMul = 251;
    let nPow = 1;
    let i: number;

    for (i = 0; i < nBorderLen - 1; i++) {
      nPow = Math.imul(nPow, nMul) >>> 0;
    }
    for (i = 0; i < nBorderLen; i++) {
      nHash = (Math.imul(nHash, nMul) + sText1.charCodeAt(i)) >>> 0;
    }
    aHashes.add(nHash);
    for (; i < nPar1Len; i++) {
      nHash = (nHash - Math.imul(nPow, sText1.charCodeAt(i - nBorderLen))) >>> 0;
      nHash = (Math.imul(nHash, nMul) + sText1.charCodeAt(i)) >>> 0;

      aHashes.add(nHash);
    }

    nHash = 0;
    for (i = 0; i < nBorderLen; i++) {
      nHash = (Math.imul(nHash, nMul) + sText2.charCodeAt(i)) >>> 0;
    }

    if (aHashes.has(nHash)) {
      return true;
    }

    for (; i < nPar2Len; i++) {
      nHash = (nHash - Math.imul(nPow, sText2.charCodeAt(i - nBorderLen))) >>> 0;
      nHash = (Math.imul(nHash, nMul) + sText2.charCodeAt(i)) >>> 0;
      if (aHashes.has(nHash)) {
        return true;
      }
    }
    return false;
  }
}

class CharArrayComparator implements ArrayComparator {
  private m_sText1: string;
  private m_sText2: string;

  constructor(sText1: string, sText2: string) {
    this.m_sText1 = sText1;
    this.m_sText2 = sText2;
  }

  GetLen1(): number { return this.m_sText1.length; }
  GetLen2(): number { return this.m_sText2.length; }

  Compare(nIdx1: number, nIdx2: number): boolean {
    if (nIdx1 < 0 || nIdx2 < 0 || nIdx1 >= this.GetLen1() || nIdx2 >= this.GetLen2()) {
      // OSL_ENSURE( false, "Index out of range!" );
      return false;
    }

    // No RSIDs (CompareRsid).
    return this.m_sText1.charCodeAt(nIdx1) === this.m_sText2.charCodeAt(nIdx2);
  }
}

/** rtl::isAsciiAlphanumeric */
const isAsciiAlphanumeric = (c: number): boolean => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);

class WordArrayComparator implements ArrayComparator {
  private m_sText1: string;
  private m_sText2: string;
  private m_pPos1: Int32Array;
  private m_pPos2: Int32Array;
  private m_nCount1: number; // number of words
  private m_nCount2: number;

  constructor(sText1: string, sText2: string) {
    this.m_sText1 = sText1;
    this.m_sText2 = sText2;
    this.m_pPos1 = new Int32Array(sText1.length + 1);
    this.m_pPos2 = new Int32Array(sText2.length + 1);

    this.m_nCount1 = WordArrayComparator.CalcPositions(this.m_pPos1, sText1);
    this.m_nCount2 = WordArrayComparator.CalcPositions(this.m_pPos2, sText2);
  }

  GetLen1(): number { return this.m_nCount1; }
  GetLen2(): number { return this.m_nCount2; }

  Compare(nIdx1: number, nIdx2: number): boolean {
    const nLen = this.m_pPos1[nIdx1 + 1]! - this.m_pPos1[nIdx1]!;
    if (nLen !== this.m_pPos2[nIdx2 + 1]! - this.m_pPos2[nIdx2]!) {
      return false;
    }
    for (let i = 0; i < nLen; i++) {
      // No RSIDs (CompareRsid).
      if (this.m_sText1.charCodeAt(this.m_pPos1[nIdx1]! + i) !== this.m_sText2.charCodeAt(this.m_pPos2[nIdx2]! + i)) {
        return false;
      }
    }
    return true;
  }

  GetCharSequence(pWordLcs1: Int32Array, pWordLcs2: Int32Array, pSubseq1: Int32Array, pSubseq2: Int32Array, nLcsLen: number): number {
    let nLen = 0;
    for (let i = 0; i < nLcsLen; i++) {
      // Check for hash collisions
      if (this.m_pPos1[pWordLcs1[i]! + 1]! - this.m_pPos1[pWordLcs1[i]!]! !== this.m_pPos2[pWordLcs2[i]! + 1]! - this.m_pPos2[pWordLcs2[i]!]!) {
        continue;
      }
      for (let j = 0; j < this.m_pPos1[pWordLcs1[i]! + 1]! - this.m_pPos1[pWordLcs1[i]!]!; j++) {
        pSubseq1[nLen] = this.m_pPos1[pWordLcs1[i]!]! + j;
        pSubseq2[nLen] = this.m_pPos2[pWordLcs2[i]!]! + j;

        if (this.m_sText1.charCodeAt(this.m_pPos1[pWordLcs1[i]!]! + j) !== this.m_sText2.charCodeAt(this.m_pPos2[pWordLcs2[i]!]! + j)) {
          nLen -= j;
          break;
        }

        nLen++;
      }
    }
    return nLen;
  }

  /** Returns nCnt, the number of words. */
  private static CalcPositions(pPos: Int32Array, sText: string): number {
    let nCnt = -1;
    for (let i = 0; i <= sText.length; ++i) {
      if (i === 0 || i === sText.length
        || !isAsciiAlphanumeric(sText.charCodeAt(i - 1))
        || !isAsciiAlphanumeric(sText.charCodeAt(i))) { // Begin new word
        nCnt++;
        pPos[nCnt] = i;
      }
    }
    return nCnt;
  }
}

/**
 * The int pointers of upstream (pLcs1 + n) are an array and an offset here: both sequences are
 * always offset alike.
 */
class CommonSubseq {
  protected m_rComparator: ArrayComparator;

  protected constructor(rComparator: ArrayComparator) {
    this.m_rComparator = rComparator;
  }

  protected FindLCS(pLcs1: Int32Array | null, pLcs2: Int32Array | null, nOff: number, nStt1: number, nEnd1: number, nStt2: number, nEnd2: number): number {
    const nLen1 = nEnd1 ? nEnd1 - nStt1 : this.m_rComparator.GetLen1();
    const nLen2 = nEnd2 ? nEnd2 - nStt2 : this.m_rComparator.GetLen2();

    // pLcs[i][j] is m_pData[i * (nLen2 + 1) + j]
    const nRow = nLen2 + 1;
    const pLcs = new Int32Array((nLen1 + 1) * nRow);

    // Find lcs
    for (let i = 1; i <= nLen1; i++) {
      for (let j = 1; j <= nLen2; j++) {
        if (this.m_rComparator.Compare(nStt1 + i - 1, nStt2 + j - 1)) pLcs[i * nRow + j] = pLcs[(i - 1) * nRow + j - 1]! + 1;
        else pLcs[i * nRow + j] = Math.max(pLcs[i * nRow + j - 1]!, pLcs[(i - 1) * nRow + j]!);
      }
    }

    const nLcsLen = pLcs[nLen1 * nRow + nLen2]!;

    // Recover the lcs in the two sequences
    if (pLcs1 && pLcs2) {
      let nIdx1 = nLen1;
      let nIdx2 = nLen2;
      let nIdx = nLcsLen - 1;

      while (nIdx1 > 0 && nIdx2 > 0) {
        if (pLcs[nIdx1 * nRow + nIdx2] === pLcs[(nIdx1 - 1) * nRow + nIdx2]) nIdx1--;
        else if (pLcs[nIdx1 * nRow + nIdx2] === pLcs[nIdx1 * nRow + nIdx2 - 1]) nIdx2--;
        else {
          nIdx1--;
          nIdx2--;
          pLcs1[nOff + nIdx] = nIdx1 + nStt1;
          pLcs2[nOff + nIdx] = nIdx2 + nStt2;
          nIdx--;
        }
      }
    }

    return nLcsLen;
  }

  static IgnoreIsolatedPieces(pLcs1: Int32Array, pLcs2: Int32Array, nLen1: number, nLen2: number, nLcsLen: number, nPieceLen: number): number {
    if (!nLcsLen) {
      return 0;
    }

    let nNext = 0;

    // Don't ignore text at the beginning of the paragraphs
    if (pLcs1[0] === 0 && pLcs2[0] === 0) {
      while (nNext < nLcsLen - 1 && pLcs1[nNext]! + 1 === pLcs1[nNext + 1] && pLcs2[nNext]! + 1 === pLcs2[nNext + 1]) {
        nNext++;
      }
      nNext++;
    }

    let nCnt = 1;

    for (let i = nNext; i < nLcsLen; i++) {
      if (i !== nLcsLen - 1 && pLcs1[i]! + 1 === pLcs1[i + 1] && pLcs2[i]! + 1 === pLcs2[i + 1]) {
        nCnt++;
      } else {
        if (nCnt > nPieceLen
          // Don't ignore text at the end of the paragraphs
          || (i === nLcsLen - 1 && pLcs1[i] === nLen1 - 1 && pLcs2[i] === nLen2 - 1)) {
          for (let j = i + 1 - nCnt; j <= i; j++) {
            pLcs2[nNext] = pLcs2[j]!;
            pLcs1[nNext] = pLcs1[j]!;
            nNext++;
          }
        }
        nCnt = 1;
      }
    }

    return nNext;
  }
}

/// Use Hirschberg's algorithm to find LCS in linear space
class LgstCommonSubseq extends CommonSubseq {
  private static readonly CUTOFF = 1 << 20; // Stop recursion at this value

  private m_pL1: Int32Array;
  private m_pL2: Int32Array;
  private m_pBuff1: Int32Array;
  private m_pBuff2: Int32Array;

  constructor(rComparator: ArrayComparator) {
    super(rComparator);
    this.m_pBuff1 = new Int32Array(rComparator.GetLen2() + 1);
    this.m_pBuff2 = new Int32Array(rComparator.GetLen2() + 1);

    this.m_pL1 = new Int32Array(rComparator.GetLen2() + 1);
    this.m_pL2 = new Int32Array(rComparator.GetLen2() + 1);
  }

  private FindL(pL: Int32Array, nStt1: number, nEnd1: number, nStt2: number, nEnd2: number): void {
    const nLen1 = nEnd1 ? nEnd1 - nStt1 : this.m_rComparator.GetLen1();
    const nLen2 = nEnd2 ? nEnd2 - nStt2 : this.m_rComparator.GetLen2();

    let currL = this.m_pBuff1;
    let prevL = this.m_pBuff2;

    // Avoid memory corruption
    if (nLen2 > this.m_rComparator.GetLen2()) {
      return;
    }

    this.m_pBuff1.fill(0, 0, nLen2 + 1);
    this.m_pBuff2.fill(0, 0, nLen2 + 1);

    // Find lcs
    for (let i = 1; i <= nLen1; i++) {
      for (let j = 1; j <= nLen2; j++) {
        if (this.m_rComparator.Compare(nStt1 + i - 1, nStt2 + j - 1)) currL[j] = prevL[j - 1]! + 1;
        else currL[j] = Math.max(currL[j - 1]!, prevL[j]!);
      }
      [currL, prevL] = [prevL, currL];
    }
    pL.set(prevL.subarray(0, nLen2 + 1));
  }

  private HirschbergLCS(pLcs1: Int32Array, pLcs2: Int32Array, nOff: number, nStt1: number, nEnd1: number, nStt2: number, nEnd2: number): number {
    const nLen1 = nEnd1 - nStt1;
    const nLen2 = nEnd2 - nStt2;

    if ((nLen1 + 1) * (nLen2 + 1) <= LgstCommonSubseq.CUTOFF) {
      if (!nLen1 || !nLen2) {
        return 0;
      }
      return this.FindLCS(pLcs1, pLcs2, nOff, nStt1, nEnd1, nStt2, nEnd2);
    }

    const nMid = Math.trunc(nLen1 / 2);

    this.FindL(this.m_pL1, nStt1, nStt1 + nMid, nStt2, nEnd2);
    this.FindL(this.m_pL2, nStt1 + nMid, nEnd1, nStt2, nEnd2);

    let nMaxPos = 0;
    let nMaxVal = -1;

    for (let i = 0; i <= nLen2; i++) {
      if (this.m_pL1[i]! + (this.m_pL2[nLen2]! - this.m_pL2[i]!) > nMaxVal) {
        nMaxPos = i;
        nMaxVal = this.m_pL1[i]! + (this.m_pL2[nLen2]! - this.m_pL2[i]!);
      }
    }

    let nRet = this.HirschbergLCS(pLcs1, pLcs2, nOff, nStt1, nStt1 + nMid, nStt2, nStt2 + nMaxPos);
    nRet += this.HirschbergLCS(pLcs1, pLcs2, nOff + nRet, nStt1 + nMid, nEnd1, nStt2 + nMaxPos, nEnd2);

    return nRet;
  }

  Find(pSubseq1: Int32Array, pSubseq2: Int32Array): number {
    let nStt = 0;
    let nCutEnd = 0;
    let nEnd1 = this.m_rComparator.GetLen1();
    let nEnd2 = this.m_rComparator.GetLen2();

    // Check for corresponding lines in the beginning of the sequences
    while (nStt < nEnd1 && nStt < nEnd2 && this.m_rComparator.Compare(nStt, nStt)) {
      pSubseq1[nStt] = nStt;
      pSubseq2[nStt] = nStt;
      nStt++;
    }

    const nOff = nStt;

    // Check for corresponding lines in the end of the sequences
    while (nStt < nEnd1 && nStt < nEnd2 && this.m_rComparator.Compare(nEnd1 - 1, nEnd2 - 1)) {
      nCutEnd++;
      nEnd1--;
      nEnd2--;
    }

    const nLen = this.HirschbergLCS(pSubseq1, pSubseq2, nOff, nStt, nEnd1, nStt, nEnd2);

    for (let i = 0; i < nCutEnd; i++) {
      pSubseq1[nOff + nLen + i] = nEnd1 + i;
      pSubseq2[nOff + nLen + i] = nEnd2 + i;
    }

    return nStt + nLen + nCutEnd;
  }
}

/// Find a common subsequence in linear time
class FastCommonSubseq extends CommonSubseq {
  private static readonly CUTOFF = 2056;

  constructor(rComparator: ArrayComparator) {
    super(rComparator);
  }

  private FindFastCS(pSeq1: Int32Array, pSeq2: Int32Array, nOff: number, nStt1: number, nEnd1: number, nStt2: number, nEnd2: number): number {
    let nCutBeg = 0;
    let nCutEnd = 0;

    // Check for corresponding lines in the beginning of the sequences
    while (nStt1 < nEnd1 && nStt2 < nEnd2 && this.m_rComparator.Compare(nStt1, nStt2)) {
      pSeq1[nOff + nCutBeg] = nStt1++;
      pSeq2[nOff + nCutBeg] = nStt2++;
      nCutBeg++;
    }

    nOff += nCutBeg;

    // Check for corresponding lines in the end of the sequences
    while (nStt1 < nEnd1 && nStt2 < nEnd2 && this.m_rComparator.Compare(nEnd1 - 1, nEnd2 - 1)) {
      nCutEnd++;
      nEnd1--;
      nEnd2--;
    }

    const nLen1 = nEnd1 - nStt1;
    const nLen2 = nEnd2 - nStt2;

    // Return if a sequence is empty
    if (nLen1 <= 0 || nLen2 <= 0) {
      for (let i = 0; i < nCutEnd; i++) {
        pSeq1[nOff + i] = nEnd1 + i;
        pSeq2[nOff + i] = nEnd2 + i;
      }
      return nCutBeg + nCutEnd;
    }

    // Cut to LCS for small values
    if (nLen1 < 3 || nLen2 < 3 || (nLen1 + 1) * (nLen2 + 1) <= FastCommonSubseq.CUTOFF) {
      const nLcsLen = this.FindLCS(pSeq1, pSeq2, nOff, nStt1, nEnd1, nStt2, nEnd2);

      for (let i = 0; i < nCutEnd; i++) {
        pSeq1[nOff + nLcsLen + i] = nEnd1 + i;
        pSeq2[nOff + nLcsLen + i] = nEnd2 + i;
      }
      return nCutBeg + nLcsLen + nCutEnd;
    }

    const nMid1 = Math.trunc(nLen1 / 2);
    const nMid2 = Math.trunc(nLen2 / 2);

    let nRad: number;
    let nPos1 = -1, nPos2 = -1;

    // Find a point of correspondence in the middle of the sequences
    for (nRad = 0; nRad * nRad < Math.min(nMid1, nMid2); nRad++) {
      // Search to the left and to the right of the middle of the first sequence
      for (let i = nMid1 - nRad; i <= nMid1 + nRad; i++) {
        if (this.m_rComparator.Compare(nStt1 + i, nStt2 + nMid2 - nRad)) {
          nPos1 = nStt1 + i;
          nPos2 = nStt2 + nMid2 - nRad;
          break;
        }
        if (this.m_rComparator.Compare(nStt1 + i, nStt2 + nMid2 + nRad)) {
          nPos1 = nStt1 + i;
          nPos2 = nStt2 + nMid2 - nRad;
          break;
        }
      }
      // Search to the left and to the right of the middle of the second sequence
      for (let i = nMid2 - nRad; i <= nMid2 + nRad; i++) {
        if (this.m_rComparator.Compare(nStt2 + nMid2 - nRad, nStt2 + i)) {
          nPos2 = nStt2 + i;
          nPos1 = nStt1 + nMid1 - nRad;
          break;
        }
        if (this.m_rComparator.Compare(nStt2 + nMid2 - nRad, nStt2 + i)) {
          nPos2 = nStt2 + i;
          nPos1 = nStt1 + nMid1 - nRad;
          break;
        }
      }
    }

    // return if no point of correspondence found
    if (nPos1 === -1) {
      for (let i = 0; i < nCutEnd; i++) {
        pSeq1[nOff + i] = nEnd1 + i;
        pSeq2[nOff + i] = nEnd2 + i;
      }
      return nCutBeg + nCutEnd;
    }

    // Run the same on the sequences to the left of the correspondence point
    let nLen = this.FindFastCS(pSeq1, pSeq2, nOff, nStt1, nPos1, nStt2, nPos2);

    pSeq1[nOff + nLen] = nPos1;
    pSeq2[nOff + nLen] = nPos2;

    // Run the same on the sequences to the right of the correspondence point
    nLen += this.FindFastCS(pSeq1, pSeq2, nOff + nLen + 1, nPos1 + 1, nEnd1, nPos2 + 1, nEnd2) + 1;

    for (let i = 0; i < nCutEnd; i++) {
      pSeq1[nOff + nLen + i] = nEnd1 + i;
      pSeq2[nOff + nLen + i] = nEnd2 + i;
    }

    return nLen + nCutBeg + nCutEnd;
  }

  Find(pSubseq1: Int32Array, pSubseq2: Int32Array): number {
    return this.FindFastCS(pSubseq1, pSubseq2, 0, 0, this.m_rComparator.GetLen1(), 0, this.m_rComparator.GetLen2());
  }
}

type Comparators = [CompareData, CompareData][];

/** The content sections of a document's text frames and shapes, in the order of its objects. */
function lcl_GetFlyContents(rDoc: SwDoc): (SwStartNode | null)[] {
  const nodes = rDoc.GetNodes();
  return rDoc.GetFlyFormats().map((f) => (f.fmt?.m_sContentId !== undefined ? nodes.FindFlySection(f.fmt.m_sContentId) : null));
}

function buildComparators(rSrcDoc: SwDoc, rDestDoc: SwDoc): Comparators {
  const aComparisons: Comparators = [];
  //compare main text
  aComparisons.push([new CompareMainText(rSrcDoc, true), new CompareMainText(rDestDoc, true)]);

  //if we have the same number of frames then try to compare within them
  const pSrcFrameFormats = lcl_GetFlyContents(rSrcDoc);
  const pDestFrameFormats = lcl_GetFlyContents(rDestDoc);
  if (pSrcFrameFormats.length === pDestFrameFormats.length) {
    for (let i = 0; i < pSrcFrameFormats.length; ++i) {
      const pSrcIdx = pSrcFrameFormats[i]!, pDestIdx = pDestFrameFormats[i]!;
      if (!pSrcIdx && !pDestIdx) continue;
      if (!pSrcIdx || !pDestIdx) break;
      // tdf#125660 don't redline GrfNode/OLENode: graphics have no content section here.
      aComparisons.push([new CompareFrameFormatText(rSrcDoc, pSrcIdx), new CompareFrameFormatText(rDestDoc, pDestIdx)]);
    }
  }
  return aComparisons;
}

/**
 * RedlineFlags::ShowInsert alone on the other document hides its deleted text. It is a copy read
 * for the comparison: its deleted text is removed (a deleted paragraph end joins two paragraphs),
 * and its insertions become plain text.
 */
function lcl_HideDeletes(rDoc: SwDoc): void {
  const nodes = rDoc.GetNodes();
  for (let i = nodes.Count() - 1; i >= 0; i--) {
    const n = nodes.node(i).GetTextNode();
    if (!n) continue;
    for (;;) {
      let h: SwTextAttr | undefined;
      for (const x of n.m_aHints) if (isDeleted(x.aAttrs.RES_TXTATR_REDLINE)) h = x;
      if (!h) break;
      n.EraseText(h.nStart, h.nEnd - h.nStart);
    }
    n.ResetAttr(0, n.Len(), ['RES_TXTATR_REDLINE']);
    const mark = n.m_aSet.RES_PARATR_REDLINE;
    delete n.m_aSet.RES_PARATR_REDLINE;
    if (isDeleted(mark)) rDoc.m_pDocumentRedlineManager.JoinNext(n);
  }
}

/**
 * SwDoc::CompareDoc: this document (rDoc's newer version, usually) gets the differences from the
 * other one as tracked changes: what the other lacks as insertions, what only the other has as
 * deletions. Returns (the difference count?) if something is different, 0 otherwise. One undo
 * step; `rPam` is the cursor it records.
 */
export function SwDoc_CompareDoc(pThis: SwDoc, rDoc: SwDoc, rPam: SwPaM, opts: SwCompareOptions = DEFAULT_COMPARE_OPTIONS): number {
  if (rDoc === pThis) return 0;

  let nRet = 0;

  // Get comparison options
  CmpOptions.eCmpMode = opts.eCmpMode;
  if (CmpOptions.eCmpMode === SwCompareMode.Auto) {
    // getRsidRoot(): no document has one here, so they never share it.
    CmpOptions.eCmpMode = SwCompareMode.ByWord;
    CmpOptions.bUseRsid = false;
    CmpOptions.nIgnoreLen = 3;
  } else {
    CmpOptions.bUseRsid = false;
    CmpOptions.nIgnoreLen = opts.bIgnorePieces ? opts.nPieceLen : 0;
  }

  s_aDocs = [pThis, rDoc];
  s_eHidden = 'Delete';
  const bDocWasModified = pThis.IsModified();
  const rSrcDoc = rDoc;

  // The styles the copies need (CopyWithFlyInFly copies them along), as a step of their own.
  const nUndo = pThis.m_aUndo.length, aRedo = [...pThis.m_aRedo];
  InsertStylesAndFieldTypes(pThis, rPam, rSrcDoc);

  lcl_HideDeletes(rSrcDoc);

  const nodes = pThis.GetNodes();
  const nInserts = nodes.GetEndOfInserts().GetIndex(), nAutotext = nodes.GetEndOfAutotext().GetIndex();
  const ranges: [number, number][] = [
    [1, nInserts - 1],
    [nInserts + 2, nAutotext - 1],
    [nodes.BodyStart(), nodes.GetEndOfContent().GetIndex() - 1],
  ];
  pThis.recordedRanges('compare-doc', rPam, ranges, () => {
    const aComparisons = buildComparators(rSrcDoc, pThis);
    const aCopy = new CopyContext(pThis, rSrcDoc);

    for (const a of aComparisons) {
      const rD0 = a[0];
      const rD1 = a[1];
      rD1.m_pCopy = aCopy;
      rD1.CompareLines(rD0);
      nRet |= rD1.ShowDiffs(rD0);
    }

    if (nRet) {
      for (const a of aComparisons) {
        const rD1 = a[1];
        rD1.SetRedlinesToDoc(!bDocWasModified);
      }
    }
  });
  s_aDocs = [];

  // Nothing different: no undo step (and the redo steps stay).
  if (!nRet) {
    while (pThis.m_aUndo.length > nUndo) pThis.Undo(rPam);
    pThis.m_aRedo = aRedo;
  } else while (pThis.m_aUndo.length > nUndo + 1) pThis.MergeLastUndo();

  return nRet;
}

/**
 * The body as it is with the hidden changes hidden, flattened: each character shown, each paragraph
 * end shown (a hidden one joins two paragraphs into one, as upstream's hidden redlines do), and a
 * token for each structure node; with the node and offset each comes from, in document order.
 */
interface HiddenText { text: string; at: { node: SwNode; content: number }[] }
function lcl_GetHiddenText(rDoc: SwDoc): HiddenText {
  const nodes = rDoc.GetNodes();
  let text = '';
  const at: { node: SwNode; content: number }[] = [];
  for (let i = nodes.BodyStart(); i < nodes.GetEndOfContent().GetIndex(); i++) {
    const n = nodes.node(i);
    const pTextNd = n.GetTextNode();
    if (!pTextNd) {
      text += String.fromCharCode(0xe000 + n.GetNodeType());
      at.push({ node: n, content: 0 });
      continue;
    }
    const aVis = lcl_GetVisible(pTextNd);
    for (let k = 0; k < aVis.text.length; k++) {
      text += aVis.text[k];
      at.push({ node: pTextNd, content: aVis.pos[k]! });
    }
    if (!isHidden(pTextNd.m_aSet.RES_PARATR_REDLINE)) {
      text += '\u2029';
      at.push({ node: pTextNd, content: pTextNd.Len() });
    }
  }
  return { text, at };
}

/** Where a position is in the flattened text: the first character, paragraph end or node at or after it. */
function lcl_GetHiddenIndex(rText: HiddenText, rNd: SwNode, nContent: number): number {
  const nIdx = rNd.GetIndex();
  let lo = 0, hi = rText.at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1, x = rText.at[mid]!;
    if (x.node.GetIndex() < nIdx || (x.node.GetIndex() === nIdx && x.content < nContent)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A position of this document: registered in its paragraph, so it moves with what is copied before it; else a structure node. */
type MergePos = SwPosition | SwNode;
const lcl_ToCmp = (p: MergePos): CmpPosition => (p instanceof SwPosition ? new CmpPosition(p.GetNode(), p.GetContentIndex()) : new CmpPosition(p, 0));

/**
 * CopyRange of the other document's text [rStt, rEnd) to rPos (the insert redline's text, with
 * the redline flags ignored): within a paragraph, or splitting it, the paragraphs between copied
 * whole. Returns the range the copy takes.
 */
function lcl_CopyRange(rCopy: CopyContext, rStt: { node: SwTextNode; content: number }, rEnd: { node: SwTextNode; content: number }, rPos: MergePos): CmpPaM {
  const nSttIdx = rStt.node.GetIndex(), nEndIdx = rEnd.node.GetIndex();
  if (!(rPos instanceof SwPosition)) {
    // Before a table or the end of the text: whole paragraphs only.
    const rDoc = s_aDocs[0]!, nodes = rDoc.GetNodes();
    const nBefore = rPos.GetIndex();
    rCopy.Build(nSttIdx, nEndIdx - 1, () => rPos.GetIndex());
    return new CmpPaM(new CmpPosition(rPos, 0), new CmpPosition(nodes.node(nBefore), 0));
  }
  const rDstNd = rPos.GetNode(), nPos = rPos.GetContentIndex();
  if (rStt.node === rEnd.node) {
    const nLen = lcl_CopyText(rCopy, rStt.node, rStt.content, rEnd.content, rDstNd, nPos);
    return new CmpPaM(new CmpPosition(rDstNd, nPos + nLen), new CmpPosition(rDstNd, nPos));
  }
  const nodes = rDstNd.GetNodes();
  if (!rStt.content && !nPos) {
    // Whole paragraphs before this one, then the start of the last one.
    const nBefore = rDstNd.GetIndex();
    rCopy.Build(nSttIdx, nEndIdx - 1, () => rDstNd.GetIndex());
    const nLen = lcl_CopyText(rCopy, rEnd.node, 0, rEnd.content, rDstNd, 0);
    return new CmpPaM(new CmpPosition(rDstNd, nLen), new CmpPosition(nodes.node(nBefore), 0));
  }
  // Split the paragraph: the copy's first paragraph ends this one, its last one starts the rest,
  // which keeps this paragraph's end.
  const aAtPos = [...rDstNd.m_aIndices].filter((x) => x !== rPos && x.m_nContent === nPos);
  const mark = rDstNd.m_aSet.RES_PARATR_REDLINE;
  const pNext = rDstNd.SplitContentNode(nPos);
  for (const x of aAtPos) x.Assign(pNext, 0);
  delete rDstNd.m_aSet.RES_PARATR_REDLINE;
  lcl_CopyText(rCopy, rStt.node, rStt.content, rStt.node.Len(), rDstNd, rDstNd.Len());
  if (nEndIdx - nSttIdx > 1) rCopy.Build(nSttIdx + 1, nEndIdx - 1, () => pNext.GetIndex());
  const { coll, set } = rCopy.ParaAttrs(rEnd.node);
  pNext.m_pColl = coll;
  pNext.m_aSet = set;
  if (mark) pNext.m_aSet.RES_PARATR_REDLINE = mark; else delete pNext.m_aSet.RES_PARATR_REDLINE;
  const nLen = lcl_CopyText(rCopy, rEnd.node, 0, rEnd.content, pNext, 0);
  return new CmpPaM(new CmpPosition(pNext, nLen), new CmpPosition(rDstNd, nPos));
}

class SaveMergeRedline {
  pSrcRedl: SwRangeRedline;
  /** pDestRedl's start and (for a deletion) end, in this document. */
  m_pStart: MergePos;
  m_pEnd: MergePos | null = null;
  private m_rSrcDoc: SwDoc;

  /** The redline's positions in the other document, mapped through the flattened texts with the insertions hidden. */
  constructor(rSrcDoc: SwDoc, rSrcText: HiddenText, rDstDoc: SwDoc, rDstText: HiddenText, rSrcRedl: SwRangeRedline) {
    this.m_rSrcDoc = rSrcDoc;
    this.pSrcRedl = rSrcRedl;
    const rRedl = rSrcDoc.m_pDocumentRedlineManager;
    const map = (rPos: { node: SwTextNode; content: number }): MergePos => {
      const k = lcl_GetHiddenIndex(rSrcText, rPos.node, rPos.content);
      const x = rDstText.at[k];
      if (!x) return rDstDoc.GetNodes().GetEndOfContent();
      const pTextNd = x.node.GetTextNode();
      return pTextNd ? new SwPosition(pTextNd, x.content) : x.node;
    };
    this.m_pStart = map(RedlineStart(rSrcRedl));

    if ('Delete' !== rSrcRedl.data.type) return;

    // mark the area as deleted
    this.m_pEnd = map(RedlineEnd(rSrcRedl, (n) => rRedl.NextInSection(n)));
  }

  InsertRedline(rDoc: SwDoc, rCopy: CopyContext): number {
    let nIns = 0;
    const rData = this.pSrcRedl.data;

    if ('Insert' === rData.type) {
      // the part was inserted so copy it from the SourceDoc
      const rSrcRedl = this.m_rSrcDoc.m_pDocumentRedlineManager;
      const pDestRedl = lcl_CopyRange(rCopy, RedlineStart(this.pSrcRedl), RedlineEnd(this.pSrcRedl, (n) => rSrcRedl.NextInSection(n)), this.m_pStart);
      if (lcl_AppendRedline(rDoc, pDestRedl, rData)) ++nIns;
    } else {
      //JP 21.09.98: Bug 55909
      // If there already is a deleted or inserted one at the same position, we have to split it!
      // Here the deletion leaves out what a change already covers.
      const pDestRedl = new CmpPaM(lcl_ToCmp(this.m_pEnd!), lcl_ToCmp(this.m_pStart));
      if (lcl_AppendRedline(rDoc, pDestRedl, rData, true)) ++nIns;
    }
    return nIns;
  }

  Release(): void {
    for (const p of [this.m_pStart, this.m_pEnd]) if (p instanceof SwPosition) p.Release();
  }
}

/**
 * SwDoc::MergeDoc: when this document and the other one have the same original text (both with
 * their insertions hidden), the other one's tracked changes are carried over. Returns their count,
 * 0 when the documents cannot be merged. One undo step; `rPam` is the cursor it records.
 */
export function SwDoc_MergeDoc(pThis: SwDoc, rDoc: SwDoc, rPam: SwPaM): number {
  if (rDoc === pThis) return 0;

  let nRet = 0;

  const nUndo = pThis.m_aUndo.length, aRedo = [...pThis.m_aRedo];

  // RedlineFlags::ShowDelete on both documents: their insertions are hidden.
  s_aDocs = [pThis, rDoc];
  s_eHidden = 'Insert';

  const rSrcDoc = rDoc;
  // CompareMainText's CompareLines and HasDiffs, reduced: the texts are compared whole, since a
  // hidden paragraph end joins paragraphs that are lines of their own here.
  const aSrcText = lcl_GetHiddenText(rSrcDoc), aDstText = lcl_GetHiddenText(pThis);
  if (aSrcText.text === aDstText.text) {
    // we want to get all redlines from the SourceDoc

    // look for all insert redlines from the SourceDoc and determine their position in the DestDoc
    const vRedlines: SaveMergeRedline[] = [];
    const nEndOfExtra = rSrcDoc.GetNodes().GetEndOfAutotext().GetIndex();
    for (const pRedl of rSrcDoc.m_pDocumentRedlineManager.GetRedlineTable()) {
      const nNd = RedlineStart(pRedl).node.GetIndex();
      const eType = pRedl.data.type;
      if (nEndOfExtra < nNd && ('Insert' === eType || 'Delete' === eType)) {
        // Found the position.
        // Then we also have to insert the redline to the line in the DestDoc.
        vRedlines.push(new SaveMergeRedline(rSrcDoc, aSrcText, pThis, aDstText, pRedl));
      }
    }

    if (vRedlines.length) {
      // Carry over all into DestDoc
      s_eHidden = 'Delete';
      // The styles the copies need, as a step of their own.
      InsertStylesAndFieldTypes(pThis, rPam, rSrcDoc);
      const nodes = pThis.GetNodes();
      const nInserts = nodes.GetEndOfInserts().GetIndex(), nAutotext = nodes.GetEndOfAutotext().GetIndex();
      const ranges: [number, number][] = [
        [1, nInserts - 1],
        [nInserts + 2, nAutotext - 1],
        [nodes.BodyStart(), nodes.GetEndOfContent().GetIndex() - 1],
      ];
      pThis.recordedRanges('merge-doc', rPam, ranges, () => {
        const aCopy = new CopyContext(pThis, rSrcDoc);
        for (const rRedline of vRedlines) nRet += rRedline.InsertRedline(pThis, aCopy);
      });
    }
    for (const rRedline of vRedlines) rRedline.Release();
  }

  s_eHidden = 'Delete';
  s_aDocs = [];

  // Nothing merged: no undo step (and the redo steps stay).
  if (!nRet) {
    while (pThis.m_aUndo.length > nUndo) pThis.Undo(rPam);
    pThis.m_aRedo = aRedo;
  } else while (pThis.m_aUndo.length > nUndo + 1) pThis.MergeLastUndo();

  return nRet;
}
