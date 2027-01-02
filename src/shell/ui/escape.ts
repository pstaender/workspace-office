/**
 * Escape for an open popup whose focus stays in the document: `close` runs and the key goes no
 * further, or the editor would take it, too (Presentation ends its text editing, Calc drops the
 * cell's input). From a control in the popup (`inside`) the key gets to that control first, whose
 * own list it may close. Returns the function that stops listening.
 */
export function onEscape(close: () => void, inside?: () => HTMLElement | null): () => void {
  const within = (e: KeyboardEvent) => !!inside?.()?.contains(e.target as Node);
  const capture = (e: KeyboardEvent) => { if (e.key === 'Escape' && !within(e)) { e.preventDefault(); e.stopPropagation(); close(); } };
  const bubble = (e: KeyboardEvent) => { if (e.key === 'Escape' && within(e)) { e.preventDefault(); close(); } };
  window.addEventListener('keydown', capture, true);
  window.addEventListener('keydown', bubble);
  return () => { window.removeEventListener('keydown', capture, true); window.removeEventListener('keydown', bubble); };
}
