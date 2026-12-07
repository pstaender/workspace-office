// Generates src/lo/sd/source/core/generated/effects.json, the custom animation presets that
// CustomAnimationPresets reads at runtime (sd/source/core/CustomAnimationPreset.cxx):
//
// - presets: every effect of sd/xml/effects.xml (the main sequence's effect nodes, one per preset
//   and sub type), as the effect's anim:par (or anim:iterate) node tree. A node is
//   [element name, attributes, children], the attributes with their ODF prefixes ("smil:dur",
//   "presentation:preset-id"; effects.xml's "pres:" is written "presentation:").
// - categories: Effects.xcu's Presets (Entrance, Emphasis, Exit, MotionPaths, Misc), each a list of
//   [category name, its label, its preset ids].
// - labels: Effects.xcu's UserInterface/Effects (a preset's label) and UserInterface/Properties (the
//   label of a sub type or of a property value), in English.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORE, ROOT, requireCore } from './lib.ts';

requireCore();
const read = (p: string) => readFileSync(join(CORE, p), 'utf8');

interface XmlNode { tag: string; attrs: Record<string, string>; children: XmlNode[] }
const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function parseXml(src: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/g;
  for (let m; (m = re.exec(src)); ) {
    if (!m[2]) continue;
    if (m[1]) { stack.pop(); continue; }
    const attrs: Record<string, string> = {};
    for (const a of m[3]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decode(a[2] ?? a[3] ?? '');
    const node: XmlNode = { tag: m[2], attrs, children: [] };
    stack[stack.length - 1]!.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}
/** The text content of an xcu value (between its tags). */
function xcuValues(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(/<node oor:name="([^"]+)" oor:op="replace">\s*<prop oor:name="Label" oor:type="xs:string">\s*<value xml:lang="en-US">([^<]*)<\/value>/g)) out.set(m[1]!, decode(m[2]!));
  return out;
}

type JsonNode = [string, Record<string, string>, JsonNode[]];
const toJson = (n: XmlNode): JsonNode => [
  n.tag,
  Object.fromEntries(Object.entries(n.attrs).filter(([k]) => !k.startsWith('xmlns')).map(([k, v]) => [k.replace(/^pres:/, 'presentation:'), v])),
  n.children.map(toJson),
];

// effects.xml: anim:seq (main sequence) > anim:par (click) > anim:par (with) > the effect
const effects = parseXml(read('sd/xml/effects.xml')).children.find((c) => c.tag === 'anim:seq')!;
const presets: JsonNode[] = [];
for (const click of effects.children) for (const withNode of click.children) for (const effect of withNode.children) presets.push(toJson(effect));

// Effects.xcu
const xcu = read('officecfg/registry/data/org/openoffice/Office/UI/Effects.xcu');
const ui = xcu.slice(xcu.indexOf('<node oor:name="UserInterface">'), xcu.indexOf('<node oor:name="Presets">'));
const effectLabels = xcuValues(ui.slice(ui.indexOf('<node oor:name="Effects">'), ui.indexOf('<node oor:name="Properties">')));
const propertyLabels = xcuValues(ui.slice(ui.indexOf('<node oor:name="Properties">'), ui.indexOf('<node oor:name="Transitions">')));
const presetsXcu = xcu.slice(xcu.indexOf('<node oor:name="Presets">'));
const categories: Record<string, [string, string, string[]][]> = {};
for (const group of presetsXcu.matchAll(/<node oor:name="(Entrance|Emphasis|Exit|MotionPaths|Misc)">([\s\S]*?)\n {4}<\/node>/g)) {
  categories[group[1]!] = [...group[2]!.matchAll(/<node oor:name="([^"]+)" oor:op="replace">\s*<prop oor:name="Label" oor:type="xs:string">\s*<value xml:lang="en-US">([^<]*)<\/value>\s*<\/prop>\s*<prop oor:name="Effects" oor:type="oor:string-list">\s*<value oor:separator=";">([^<]*)<\/value>/g)]
    .map((m) => [m[1]!, decode(m[2]!), m[3]!.split(';').filter(Boolean)]);
}

const out = join(ROOT, 'src/lo/sd/source/core/generated');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'effects.json'), `${JSON.stringify({
  categories,
  labels: Object.fromEntries(effectLabels),
  properties: Object.fromEntries(propertyLabels),
  presets,
}).replace(/\],\["anim:(par|iterate)"/g, '],\n["anim:$1"')}\n`);
console.log(`effects.json: ${presets.length} preset nodes, ${effectLabels.size} labels, ${Object.values(categories).flat().length} categories`);
