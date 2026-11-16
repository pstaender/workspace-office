// Shared editing in the shared UI: File > Share's dialog (share on a collaboration server, or the
// invitation link of a shared document and who has it open) and the badge beside the document's
// title with the other users' initials. Not LibreOffice's: its collaboration is Collabora Online's.
import { useState, type FormEvent } from 'react';
import { t } from '../i18n.ts';
import { inviteLink, type CollabPeer } from '../collab.ts';
import type { AnyController as Controller } from '../appcontroller.ts';
import { Field, Modal } from './Dialogs.tsx';

export const initialsOf = (name: string): string => name.split(/\s+/).filter(Boolean).map((w) => [...w][0]).join('').slice(0, 2).toUpperCase() || '?';

function Avatar({ name, color, title }: { name: string; color: string; title?: string }) {
  return <span className="avatar" style={{ background: color }} title={title ?? name} aria-label={title ?? name}>{initialsOf(name)}</span>;
}

/** Beside the title: the connection, the others' initials; a click opens the Share dialog. */
export function CollabBadge({ c }: { c: Controller }) {
  const s = c.collabSession;
  if (!s) return null;
  const peers = [...s.peers.values()] as CollabPeer[];
  const status = t(`share.status.${s.status}`);
  return (
    <button type="button" className={`collab-badge ${s.status}`} title={`${status} · ${t('share.people', { n: peers.length + 1 })}`} aria-label={t('share.title')}
      onMouseDown={(e) => e.preventDefault()} onClick={() => c.setDialog('share')}>
      <span className="collab-dot" aria-hidden="true" />
      {peers.slice(0, 4).map((p) => <Avatar key={p.client} name={p.name || t('share.anonymous')} color={p.color} />)}
      {peers.length > 4 && <span className="avatar more">+{peers.length - 4}</span>}
    </button>
  );
}

/** File > Share. */
export function ShareDialog({ c }: { c: Controller }) {
  const s = c.collabSession;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const share = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    if (name && name !== c.userFullName) c.author = name;
    if (s) { c.setDialog(null); return; }
    const server = String(f.get('server') ?? '').trim();
    setBusy(true);
    setError('');
    try {
      await c.share(server);
    } catch (err) {
      setError(t('share.failed', { error: (err as Error).message }));
    } finally { setBusy(false); }
  };

  const link = s ? inviteLink(s.url) : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* the field can still be copied by hand */ }
  };
  const peers = s ? ([...s.peers.values()] as CollabPeer[]) : [];
  return (
    <Modal c={c} title={t('share.title')}>
      <form onSubmit={(e) => void share(e)} className="share-dialog">
        {!s && <p>{t('share.intro')}</p>}
        <Field label={t('share.yourName')}><input name="name" defaultValue={c.userFullName} placeholder={t('share.anonymous')} autoFocus={!c.userFullName} required={!s} /></Field>
        {!s && <Field label={t('share.server')}><input name="server" type="url" required defaultValue={c.collabServer} spellCheck={false} /></Field>}
        {s && <>
          <Field label={t('share.link')}>
            <span className="share-link">
              <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label={t('share.link')} />
              <button type="button" onClick={() => void copy()}>{copied ? t('share.copied') : t('share.copy')}</button>
            </span>
          </Field>
          <p className="share-hint">{t('share.linkHint')}</p>
          <ul className="share-people" aria-label={t('share.people', { n: peers.length + 1 })}>
            <li><Avatar name={c.userFullName || t('share.anonymous')} color={s.color} /> {c.userFullName || t('share.anonymous')} <span className="muted">({t('share.you')})</span></li>
            {peers.map((p) => <li key={p.client}><Avatar name={p.name || t('share.anonymous')} color={p.color} /> {p.name || t('share.anonymous')}</li>)}
          </ul>
          <p className="share-hint">{t(`share.status.${s.status}`)} · <a href={s.downloadUrl} download>{t('share.serverCopy')}</a></p>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {s && <button type="button" className="danger" onClick={() => { c.leaveShared(); c.setDialog(null); }}>{t('share.leave')}</button>}
          <button type="button" onClick={() => c.setDialog(null)}>{t(s ? 'common.close' : 'common.cancel')}</button>
          <button type="submit" className="primary" disabled={busy}>{s ? t('common.ok') : busy ? t('share.sharing') : t('share.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}
