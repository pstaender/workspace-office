// The comment sidebar (SwPostItMgr and SwAnnotationWin): one card per thread beside the page, at
// its first comment's anchor and pushed down so that cards never overlap. A thread is a comment
// and its replies (SwPostItField's parent), in the order of the document; the card ends with a
// field to reply. Cards are DOM, so comment text is editable with the browser's own text field
// and reachable by assistive technology.
import { useLayoutEffect, useRef } from 'react';
import { TWIPS_PER_CSS_PX } from '@lo/sw/source/core/view/paint.ts';
import { COMMENT_SIDEBAR } from '@lo/sw/source/core/layout/pagechg.ts';
import type { SwPostItField } from '@lo/sw/inc/hintids.ts';
import { t } from '@shell/i18n.ts';
import type { Controller } from '../controller.ts';

const GAP = 8; // px between stacked cards

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

function Note({ c, f, top, thread }: { c: Controller; f: SwPostItField; top: boolean; thread: boolean }) {
  const date = new Date(f.date);
  const doc = c.sh.m_pDoc;
  const remove = t(top && thread ? 'comment.deleteThread' : 'comment.delete');
  return (
    <div className={`note${top ? '' : ' reply'}`}>
      <header>
        <span className="initials" aria-hidden>{initials(f.author)}</span>
        <span className="who">
          <strong title={f.author}>{f.author}</strong>
          <time dateTime={f.date}>{Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
        </span>
        {top && <button type="button" className={f.resolved ? 'on' : undefined} aria-pressed={f.resolved} aria-label={t('comment.resolveThread')} title={t('comment.resolveThread')}
          onClick={() => doc.ToggleResolvedForThread(c.sh.m_pCursor, f.id)}>✓</button>}
        <button type="button" aria-label={remove} title={remove}
          onClick={() => { doc.DeleteAnnotations(c.sh.m_pCursor, top ? doc.GetCommentThread(f.id).map((x) => x.id) : [f.id]); c.focusEditor(); }}>×</button>
      </header>
      {/* Keyed by the text: a change from elsewhere (another user) shows at once. */}
      <textarea key={`${f.id}:${f.text}`} aria-label="Comment text" data-comment={f.id} defaultValue={f.text} rows={Math.max(1, f.text.split('\n').length)}
        onBlur={(e) => { if (e.target.value !== f.text) doc.SetAnnotation(f.id, { text: e.target.value }); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.currentTarget.blur(); c.focusEditor(); } }} />
    </div>
  );
}

/** FN_REPLY: the reply answers the thread's last comment and is anchored right behind it. */
function reply(c: Controller, last: SwPostItField, text: string): void {
  const id = c.sh.ReplyPostIt(last.id, c.author);
  if (!id) return;
  // One undo step: the reply with its text.
  c.sh.m_pDoc.SetAnnotation(id, { text });
  c.sh.m_pDoc.MergeLastUndo();
}

export function Comments({ c }: { c: Controller }) {
  const root = c.sh.m_pRoot, doc = c.sh.m_pDoc;
  const refs = useRef(new Map<string, HTMLElement>());
  const all = root.m_bShowComments ? root.m_aAnnotationAnchors : [];
  // The threads, by their top comment, at the first anchor laid out.
  const threads = new Map<string, { anchor: (typeof all)[number]; notes: SwPostItField[] }>();
  for (const a of all) {
    const top = doc.GetTopReplyNote(a.field.id) ?? a.field;
    const th = threads.get(top.id);
    if (th) th.notes.push(a.field); else threads.set(top.id, { anchor: a, notes: [a.field] });
  }
  for (const th of threads.values()) {
    // The top comment first, the replies in the order of the document.
    th.notes.sort((x, y) => (doc.GetTopReplyNote(x.id) === x ? -1 : 0) - (doc.GetTopReplyNote(y.id) === y ? -1 : 0));
  }
  const shown = [...threads.entries()].filter(([, th]) => c.showResolvedComments || !th.notes[0]!.resolved);
  const f = c.zoom / TWIPS_PER_CSS_PX;

  // Stack the cards top-down once their heights are known.
  useLayoutEffect(() => {
    let bottom = -Infinity;
    for (const [id, th] of shown) {
      const el = refs.current.get(id);
      if (!el) continue;
      const top = Math.max(th.anchor.y * f, bottom + GAP);
      el.style.top = `${top}px`;
      bottom = top + el.offsetHeight;
    }
  });

  if (!shown.length) return null;
  return (
    <div className="comments" aria-label="Comments">
      {shown.map(([id, th]) => {
        const first = th.notes[0]!, last = th.notes[th.notes.length - 1]!;
        return (
          <article key={id} ref={(el) => { if (el) refs.current.set(id, el); else refs.current.delete(id); }}
            className={`comment${first.resolved ? ' resolved' : ''}`} style={{ left: `${(th.anchor.page.aFrame.Right() + 120) * f}px`, width: `${(COMMENT_SIDEBAR - 240) * f}px` }}
            aria-label={`Comment by ${first.author}`}
            onMouseDown={(e) => e.stopPropagation()}>
            {th.notes.map((n) => <Note key={n.id} c={c} f={n} top={n === first} thread={th.notes.length > 1} />)}
            <textarea className="reply-field" data-reply={id} placeholder={t('comment.replyPlaceholder')} aria-label={t('comment.reply')} rows={1}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                if (e.key === 'Enter' && !e.shiftKey && el.value.trim()) { e.preventDefault(); const text = el.value.trim(); el.value = ''; reply(c, last, text); }
                else if (e.key === 'Escape') { el.value = ''; el.blur(); c.focusEditor(); }
              }} />
          </article>
        );
      })}
    </div>
  );
}
