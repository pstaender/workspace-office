// SPDX-License-Identifier: MPL-2.0
// @upstream oox/source/core/relations.cxx reduced
// Relations and Relations::getFragmentPathFromRelId / getFragmentPathFromFirstType over an OOXML
// package read into memory: a part's relationships (its _rels/<name>.rels) with their targets made
// absolute, the parts parsed as XML (cached), and the package's content types. Reduced: the
// package is the map of its zip entries (FilterBase's storage is not ported); part names are
// compared without case, as OPC requires.
import { childElements, parseXml, type XmlElement } from '../../../xmloff/source/core/xmlparse.ts';

export interface Relation { readonly type: string; readonly target: string; readonly external: boolean }

/** The local name of an element (without its namespace prefix). */
export const localName = (e: XmlElement): string => e.name.slice(e.name.indexOf(':') + 1);

export class OoxPackage {
  private readonly maLower: Map<string, string>;
  private readonly maXml = new Map<string, XmlElement | undefined>();
  private readonly maRels = new Map<string, Map<string, Relation>>();
  private readonly maDecoder = new TextDecoder();
  readonly maFiles: ReadonlyMap<string, Uint8Array>;

  constructor(rFiles: ReadonlyMap<string, Uint8Array>) {
    this.maFiles = rFiles;
    this.maLower = new Map([...rFiles.keys()].map((k) => [k.toLowerCase(), k]));
  }

  /** A part's bytes (a leading slash and the case of its name do not matter). */
  getPart(rPath: string): Uint8Array | undefined {
    const p = rPath.replace(/^\//, '');
    return this.maFiles.get(p) ?? this.maFiles.get(this.maLower.get(p.toLowerCase()) ?? '');
  }

  /** A part's root element, or undefined when there is no such part or it is not XML. */
  getRoot(rPath: string): XmlElement | undefined {
    const p = rPath.replace(/^\//, '');
    if (!this.maXml.has(p)) {
      const b = this.getPart(p);
      let root: XmlElement | undefined;
      try { root = b ? childElements(parseXml(this.maDecoder.decode(b)))[0] : undefined; } catch { root = undefined; }
      this.maXml.set(p, root);
    }
    return this.maXml.get(p);
  }

  /** Relations: a part's relationships by their id ('' is the package's own). */
  getRelations(rPart: string): Map<string, Relation> {
    const p = rPart.replace(/^\//, '');
    let out = this.maRels.get(p);
    if (out) return out;
    out = new Map();
    const dir = p.slice(0, p.lastIndexOf('/') + 1);
    const r = this.getRoot(`${dir}_rels/${p.slice(dir.length)}.rels`);
    for (const e of r ? childElements(r).filter((x) => localName(x) === 'Relationship') : []) {
      const target = e.attrs.get('Target') ?? '';
      const external = e.attrs.get('TargetMode') === 'External';
      let t = external ? target : target.startsWith('/') ? target.slice(1) : dir + target;
      if (!external) {
        const parts: string[] = [];
        for (const s of t.split('/')) { if (s === '..') parts.pop(); else if (s !== '.') parts.push(s); }
        t = parts.join('/');
      }
      out.set(e.attrs.get('Id') ?? '', { type: e.attrs.get('Type') ?? '', target: t, external });
    }
    this.maRels.set(p, out);
    return out;
  }

  /** Relations::getFragmentPathFromRelId */
  getFragmentPathFromRelId(rPart: string, rId: string): string {
    const r = this.getRelations(rPart).get(rId);
    return r && !r.external ? r.target : '';
  }

  /** Relations::getFragmentPathFromFirstTypeFromOfficeDoc: the first relation of a type (its last path segment). */
  getFragmentPathFromFirstType(rPart: string, rType: string): string {
    for (const r of this.getRelations(rPart).values()) if (!r.external && r.type.endsWith(`/${rType}`)) return r.target;
    return '';
  }

  /** Whether a part has a relationship of a type. */
  hasRelationOfType(rPart: string, rType: string): boolean {
    for (const r of this.getRelations(rPart).values()) if (r.type.endsWith(`/${rType}`)) return true;
    return false;
  }

  /** The content type [Content_Types].xml gives a part (its Override, else its extension's Default). */
  getContentType(rPath: string): string {
    const p = rPath.replace(/^\//, '').toLowerCase();
    const ct = this.getRoot('[Content_Types].xml');
    let byExt = '';
    for (const e of ct ? childElements(ct) : []) {
      if (localName(e) === 'Override' && (e.attrs.get('PartName') ?? '').replace(/^\//, '').toLowerCase() === p) return e.attrs.get('ContentType') ?? '';
      if (localName(e) === 'Default' && p.endsWith(`.${(e.attrs.get('Extension') ?? '').toLowerCase()}`)) byExt = e.attrs.get('ContentType') ?? '';
    }
    return byExt;
  }
}
