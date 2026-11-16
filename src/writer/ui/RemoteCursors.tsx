// Shared editing: the other users' cursors and selections over the document, each in the user's
// colour with their name on a flag above the cursor (as online office suites show them). Placed in
// document coordinates in the edit window's spacer, like the comment cards.
import { TWIPS_PER_CSS_PX } from '@lo/sw/source/core/view/paint.ts';
import type { SwTextNode } from '@lo/sw/inc/ndtxt.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';
import type { WriterPresence } from '../collab.ts';

const at = (node: number, content: number) => ({ GetNodeIndex: () => node, GetContentIndex: () => content });

export function RemoteCursors({ c }: { c: Controller }) {
  const s = c.collab?.session;
  if (!s || !s.peers.size) return null;
  const f = c.zoom / TWIPS_PER_CSS_PX;
  const nodes = c.sh.m_pDoc.GetNodes();
  const text = (i: number): SwTextNode | null => { const n = i >= 0 && i < nodes.Count() ? nodes.node(i) : null; return n?.IsTextNode() ? n : null; };
  return (
    <div className="remote-cursors" aria-hidden="true">
      {[...s.peers.values()].map((p) => {
        const d = p.data as WriterPresence | undefined;
        const n = d ? text(d.node) : null;
        if (!d || !n) return null;
        const r = c.sh.m_pRoot.GetCharRect(n, Math.min(d.content, n.Len()));
        if (!r) return null;
        let sel: { x: number; y: number; w: number; h: number }[] = [];
        if ((d.markNode !== d.node || d.markContent !== d.content) && text(d.markNode)) {
          const [a, b] = d.markNode < d.node || (d.markNode === d.node && d.markContent < d.content)
            ? [at(d.markNode, d.markContent), at(d.node, d.content)] : [at(d.node, d.content), at(d.markNode, d.markContent)];
          sel = c.sh.GetRangeRects(a, b);
        }
        const name = p.name || t('share.anonymous');
        return (
          <div key={p.client} className="remote-cursor" style={{ ['--peer' as string]: p.color }}>
            {sel.map((x, i) => <div key={i} className="remote-selection" style={{ left: x.x * f, top: x.y * f, width: x.w * f, height: x.h * f }} />)}
            <div className="remote-caret" style={{ left: r.Left() * f, top: r.Top() * f, height: Math.max(r.Height(), 200) * f }}>
              <span className="remote-name">{name}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
