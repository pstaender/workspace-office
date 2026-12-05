// SPDX-License-Identifier: MPL-2.0
// @upstream sc/source/filter/excel/excrecds.cxx partial
// The protection records' OOXML: XclExpSheetProtection::SaveXml (sheetProtection with its
// password hashes, options and protectedRanges) and excdoc.cxx's lcl_AddWorkbookProtection
// (workbookProtection, written by XclExpWindowProtection and XclExpProtection; XclExpPassHash
// writes nothing in OOXML).
import type { ScDocument } from '../../core/data/document.ts';
import { ScRefFlags, type SCTAB } from '../../../inc/address.ts';
import { ScDocProtection, ScOoxPasswordHash, ScPasswordHash, ScTableProtectionOption } from '../../../inc/tabprotection.ts';
import { escapeXml } from '../../../../xmloff/source/core/xmlparse.ts';
import { FormulaGrammar } from '../../../../include/formula/grammar.ts';

const ToPsz = (b: boolean) => (b ? 'true' : 'false');

/** XclExpSheetProtection::SaveXml */
export function SaveSheetProtectionXml(rDoc: ScDocument, nTab: SCTAB): string {
  if (!rDoc.IsTabProtected(nTab)) return '';
  const pTabProtect = rDoc.GetTabProtection(nTab);
  if (!pTabProtect) return '';

  const rPH = pTabProtect.getOoxPasswordHash();
  // Do not write any hash attributes if there is no password.
  const aPH = rPH.hasPassword() ? rPH : new ScOoxPasswordHash();

  const aHash = pTabProtect.getPasswordHash(ScPasswordHash.PASSHASH_XL);
  const sHash = aHash.length >= 2 ? ((aHash[0]! << 8) | aHash[1]!).toString(16) : null;
  const O = ScTableProtectionOption;
  const opt = (o: ScTableProtectionOption) => pTabProtect.isOptionEnabled(o);
  const attrs: [string, string | null][] = [
    ['algorithmName', aPH.maAlgorithmName || null],
    ['hashValue', aPH.maHashValue || null],
    ['saltValue', aPH.maSaltValue || null],
    ['spinCount', aPH.mnSpinCount ? String(aPH.mnSpinCount) : null],
    ['sheet', ToPsz(true)],
    ['password', sHash],
    ['objects', opt(O.OBJECTS) ? null : ToPsz(true)],
    ['scenarios', opt(O.SCENARIOS) ? null : ToPsz(true)],
    ['formatCells', opt(O.FORMAT_CELLS) ? ToPsz(false) : null],
    ['formatColumns', opt(O.FORMAT_COLUMNS) ? ToPsz(false) : null],
    ['formatRows', opt(O.FORMAT_ROWS) ? ToPsz(false) : null],
    ['insertColumns', opt(O.INSERT_COLUMNS) ? ToPsz(false) : null],
    ['insertRows', opt(O.INSERT_ROWS) ? ToPsz(false) : null],
    ['insertHyperlinks', opt(O.INSERT_HYPERLINKS) ? ToPsz(false) : null],
    ['deleteColumns', opt(O.DELETE_COLUMNS) ? ToPsz(false) : null],
    ['deleteRows', opt(O.DELETE_ROWS) ? ToPsz(false) : null],
    ['selectLockedCells', opt(O.SELECT_LOCKED_CELLS) ? null : ToPsz(true)],
    ['sort', opt(O.SORT) ? ToPsz(false) : null],
    ['autoFilter', opt(O.AUTOFILTER) ? ToPsz(false) : null],
    ['pivotTables', opt(O.PIVOT_TABLES) ? ToPsz(false) : null],
    ['selectUnlockedCells', opt(O.SELECT_UNLOCKED_CELLS) ? null : ToPsz(true)],
  ];
  let s = `<sheetProtection${attrs.filter(([, v]) => v !== null).map(([k, v]) => ` ${k}="${escapeXml(v!)}"`).join('')}/>`;

  const rProts = pTabProtect.getEnhancedProtection();
  if (!rProts.length) return s;

  s += '<protectedRanges>';
  for (const rProt of rProts) {
    if (!rProt.maRangeList) continue; // Excel refuses to open if sqref is missing from a protectedRange

    const sqref = rProt.maRangeList.Format(rDoc, ScRefFlags.VALID, FormulaGrammar.CONV_XL_OOX, ' '); // XclXmlUtils::ToOString
    const a: [string, string | null][] = [
      ['name', rProt.maTitle || null],
      ['securityDescriptor', rProt.maSecurityDescriptorXML || null],
      /* XXX 'password' is not part of OOXML, but Excel2013
       * writes it if loaded from BIFF, in which case
       * 'algorithmName', 'hashValue', 'saltValue' and
       * 'spinCount' are absent; so do we if it was present. */
      ['password', rProt.mnPasswordVerifier ? rProt.mnPasswordVerifier.toString(16) : null],
      ['algorithmName', rProt.maPasswordHash.maAlgorithmName || null],
      ['hashValue', rProt.maPasswordHash.maHashValue || null],
      ['saltValue', rProt.maPasswordHash.maSaltValue || null],
      ['spinCount', rProt.maPasswordHash.mnSpinCount ? String(rProt.maPasswordHash.mnSpinCount) : null],
      ['sqref', sqref],
    ];
    s += `<protectedRange${a.filter(([, v]) => v !== null).map(([k, v]) => ` ${k}="${escapeXml(v!)}"`).join('')}/>`;
  }
  s += '</protectedRanges>';
  return s;
}

/** lcl_AddWorkbookProtection (excdoc.cxx): lockWindows and lockStructure of a protected document. */
export function SaveWorkbookProtectionXml(rDoc: ScDocument): string {
  const pProtect = rDoc.GetDocProtection();
  if (pProtect && pProtect.isProtected())
    return `<workbookProtection lockWindows="${ToPsz(pProtect.isOptionEnabled(ScDocProtection.WINDOWS))}" lockStructure="${ToPsz(pProtect.isOptionEnabled(ScDocProtection.STRUCTURE))}"/>`;
  return '<workbookProtection/>';
}
