// SPDX-License-Identifier: MPL-2.0
// @upstream xmloff/source/text/txtflde.cxx reduced
// XMLTextFieldExport::ExportFieldHelper for the fields the edit engine keeps (flditem.ts).
import { escapeXml } from '../core/xmlparse.ts';
import type { SvxFieldData } from '../../../editeng/source/items/flditem.ts';

/** A field as its element; fnDataStyle writes the data style of a date or time format and gives its name. */
export function ExportTextField(f: SvxFieldData, fnDataStyle: (nFormat: number) => string): string {
  switch (f.eKind) {
    case 'page': return '<text:page-number>&lt;number&gt;</text:page-number>';
    case 'pages': return '<text:page-count>&lt;count&gt;</text:page-count>';
    case 'pagetitle': return '<loext:page-name>&lt;slide-name&gt;</loext:page-name>';
    case 'header': return '<presentation:header/>';
    case 'footer': return '<presentation:footer/>';
    case 'datetime': return '<presentation:date-time/>';
    case 'date': return `<text:date style:data-style-name="${fnDataStyle(f.eFormat)}"${f.nFixDate !== undefined ? ` text:date-value="${new Date(f.nFixDate).toISOString().slice(0, 10)}" text:fixed="true"` : ''}/>`;
    case 'time': return `<text:time style:data-style-name="${fnDataStyle(f.eFormat << 4)}"${f.nFixTime !== undefined ? ` text:time-value="${new Date(f.nFixTime).toISOString().slice(0, 19)}" text:fixed="true"` : ''}/>`;
    case 'author': return `<text:author-name text:fixed="${f.aFix !== undefined}">${escapeXml(f.aFix ?? '')}</text:author-name>`;
    case 'file': return `<text:file-name text:display="name-and-extension"${f.aFix !== undefined ? ' text:fixed="true"' : ''}>${escapeXml(f.aFix ?? '')}</text:file-name>`;
  }
}
