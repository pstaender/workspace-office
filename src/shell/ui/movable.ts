// Moving dialogs: every modal <dialog> of the suite can be dragged by its title (the h2 at its top),
// for instance to see the chart or the cells a dialog edits. The offset is kept in the dialog's
// `translate`, so the dialog's own centring stays; the title bar stays reachable in the window.
// Not a port: LibreOffice's dialogs are windows the window manager moves.

const TITLE = 'dialog > h2';
/** How much of the dialog stays inside the window when it is dragged away (px). */
const KEEP = 60;

let bInstalled = false;

/** Lets every dialog's title move it; call once at an app's start. */
export function installMovableDialogs(doc: Document = document): void {
  if (bInstalled) return;
  bInstalled = true;
  doc.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    const pTitle = e.target.closest(TITLE);
    const pDialog = pTitle?.parentElement;
    if (!pTitle || !(pDialog instanceof HTMLDialogElement) || pDialog.classList.contains('command-popup')) return;
    e.preventDefault();
    const [x0, y0] = (pDialog.dataset.moved ?? '0 0').split(' ').map(Number) as [number, number];
    const nStartX = e.clientX, nStartY = e.clientY;
    const r = pDialog.getBoundingClientRect();
    const win = doc.defaultView!;
    const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);
    pTitle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = clamp(ev.clientX - nStartX, KEEP - r.right, win.innerWidth - KEEP - r.left);
      const dy = clamp(ev.clientY - nStartY, -r.top, win.innerHeight - KEEP - r.top);
      const x = x0 + dx, y = y0 + dy;
      pDialog.dataset.moved = `${x} ${y}`;
      pDialog.style.translate = `${x}px ${y}px`;
    };
    const end = () => {
      pTitle.removeEventListener('pointermove', move as EventListener);
      pTitle.removeEventListener('pointerup', end);
      pTitle.removeEventListener('pointercancel', end);
    };
    pTitle.addEventListener('pointermove', move as EventListener);
    pTitle.addEventListener('pointerup', end);
    pTitle.addEventListener('pointercancel', end);
  });
}
