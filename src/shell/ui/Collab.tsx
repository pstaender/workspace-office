// Shared editing in the shared UI: File > Share's dialog (share on a collaboration server, or the
// invitation link of a shared document and who has it open) and the badge beside the document's
// title with the other users' initials. Not LibreOffice's: its collaboration is Collabora Online's.
import { useEffect, useState, type FormEvent } from 'react';
import { t } from '../i18n.ts';
import { CollabAuthError, inviteLink, login, logout, newSharePassword, serverInfo, storedLogin, type CollabPeer } from '../collab.ts';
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

/** A password field: shown or hidden, copied to the clipboard, and (when `generate`) made anew. */
function PasswordField({ name, label, value, onChange, generate, readOnly }: { name?: string; label: string; value: string; onChange?: (v: string) => void; generate?: () => void; readOnly?: boolean }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* shown, it can be copied by hand */ setShown(true); }
  };
  return (
    <Field label={label}>
      <span className="share-link share-password">
        <input name={name} type={shown ? 'text' : 'password'} value={value} readOnly={readOnly} required={!readOnly}
          pattern="[A-Za-z0-9]{6}" minLength={6} maxLength={6} title={t('share.passwordRule')} autoComplete="off" spellCheck={false}
          onChange={(e) => onChange?.(e.target.value.replace(/[^A-Za-z0-9]/g, ''))} aria-label={label} />
        <button type="button" aria-pressed={shown} onClick={() => setShown(!shown)}>{t(shown ? 'share.hide' : 'share.show')}</button>
        {generate && <button type="button" onClick={generate} title={t('share.generate')}>{t('share.generate')}</button>}
        <button type="button" onClick={() => void copy()}>{copied ? t('share.copied') : t('share.copy')}</button>
      </span>
    </Field>
  );
}

/** A document's password asked before it opens (an invitation link to a protected document). */
function JoinDialog({ c, url, error: shownError }: { c: Controller; url: string; error?: string }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const join = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    if (name && name !== c.userFullName) c.author = name;
    setBusy(true);
    try { await c.openShared(url, password); } finally { setBusy(false); }
  };
  const cancel = () => {
    c.joinRequest = null;
    c.setDialog(null);
    try { const u = new URL(location.href); u.searchParams.delete('url'); history.replaceState(null, '', u.href); } catch { /* not in a browser */ }
    void c.restore();
  };
  return (
    <Modal c={c} title={t('share.joinTitle')}>
      <form onSubmit={(e) => void join(e)} className="share-dialog">
        <p>{t('share.joinIntro')}</p>
        <Field label={t('share.yourName')}><input name="name" defaultValue={c.userFullName} placeholder={t('share.anonymous')} /></Field>
        <PasswordField label={t('share.password')} value={password} onChange={setPassword} />
        {shownError && <p className="error" role="alert">{shownError}</p>}
        <footer>
          <button type="button" onClick={cancel}>{t('common.cancel')}</button>
          <button type="submit" className="primary" disabled={busy}>{t('share.join')}</button>
        </footer>
      </form>
    </Modal>
  );
}

/** File > Share. */
export function ShareDialog({ c }: { c: Controller }) {
  const s = c.collabSession;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [server, setServer] = useState(c.collabServer);
  // What the server asks of those who share, and this browser's login there.
  const [loginRequired, setLoginRequired] = useState(false);
  const [account, setAccount] = useState(() => storedLogin(c.collabServer));
  const [protect, setProtect] = useState(true);
  const [password, setPassword] = useState(newSharePassword);
  const [confirmStop, setConfirmStop] = useState(false);

  useEffect(() => {
    if (s || c.joinRequest) return;
    let live = true;
    setAccount(storedLogin(server));
    serverInfo(server).then((i) => { if (live) setLoginRequired(i.loginRequired); }, () => { if (live) setLoginRequired(false); });
    return () => { live = false; };
  }, [server, s, c.joinRequest]);

  if (c.joinRequest && !s) return <JoinDialog c={c} url={c.joinRequest.url} error={c.joinRequest.error} />;

  const share = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    if (name && name !== c.userFullName) c.author = name;
    if (s) { c.setDialog(null); return; }
    setBusy(true);
    setError('');
    try {
      if (loginRequired && !account) setAccount(await login(server, String(f.get('email') ?? '').trim(), String(f.get('account-password') ?? '')));
      await c.share(server, protect ? password : '');
    } catch (err) {
      if (err instanceof CollabAuthError && err.login) { setLoginRequired(true); setAccount(null); }
      setError(err instanceof CollabAuthError ? err.message : t('share.failed', { error: (err as Error).message }));
    } finally { setBusy(false); }
  };

  const stop = async () => {
    if (!confirmStop) { setConfirmStop(true); return; }
    try { await c.stopShared(); c.setDialog(null); } catch (err) { setError(t('share.stopFailed', { error: (err as Error).message })); }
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
        {!s && <>
          <Field label={t('share.server')}><input name="server" type="url" required value={server} onChange={(e) => setServer(e.target.value.trim())} spellCheck={false} /></Field>
          {account
            ? <p className="share-hint">{t('share.signedIn', { email: account.email })} · <button type="button" className="link" onClick={() => { void logout(server); setAccount(null); }}>{t('share.signOut')}</button></p>
            : loginRequired && <>
              <p className="share-hint">{t('share.loginIntro')}</p>
              <Field label={t('share.email')}><input name="email" type="email" required autoComplete="username" /></Field>
              <Field label={t('share.accountPassword')}><input name="account-password" type="password" required autoComplete="current-password" /></Field>
            </>}
          <label className="check"><input type="checkbox" checked={protect} onChange={(e) => setProtect(e.target.checked)} /> {t('share.protect')}</label>
          {protect && <>
            <PasswordField label={t('share.password')} value={password} onChange={setPassword} generate={() => setPassword(newSharePassword())} />
            <p className="share-hint">{t('share.passwordHint')}</p>
          </>}
        </>}
        {s && <>
          <Field label={t('share.link')}>
            <span className="share-link">
              <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label={t('share.link')} />
              <button type="button" onClick={() => void copy()}>{copied ? t('share.copied') : t('share.copy')}</button>
            </span>
          </Field>
          {s.access.password && <PasswordField label={t('share.password')} value={s.access.password} readOnly />}
          <p className="share-hint">{t(s.access.password ? 'share.linkHintProtected' : 'share.linkHint')}</p>
          <ul className="share-people" aria-label={t('share.people', { n: peers.length + 1 })}>
            <li><Avatar name={c.userFullName || t('share.anonymous')} color={s.color} /> {c.userFullName || t('share.anonymous')} <span className="muted">({t(s.access.role === 'owner' ? 'share.youOwner' : 'share.you')})</span></li>
            {peers.map((p) => <li key={p.client}><Avatar name={p.name || t('share.anonymous')} color={p.color} /> {p.name || t('share.anonymous')}</li>)}
          </ul>
          <p className="share-hint">{t(`share.status.${s.status}`)} · <a href={s.downloadUrl} download>{t('share.serverCopy')}</a></p>
          <p className="share-hint">{t(s.access.role === 'owner' ? 'share.leaveHintOwner' : s.canStop ? 'share.leaveHintOwnerLeft' : 'share.leaveHint')}</p>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>
          {s && s.canStop && <button type="button" className="danger" onClick={() => void stop()}>{t(confirmStop ? 'share.stopConfirm' : 'share.stop')}</button>}
          {s && <button type="button" onClick={() => { c.leaveShared(); c.setDialog(null); }}>{t('share.leave')}</button>}
          <button type="button" onClick={() => c.setDialog(null)}>{t(s ? 'common.close' : 'common.cancel')}</button>
          <button type="submit" className="primary" disabled={busy}>{s ? t('common.ok') : busy ? t('share.sharing') : t('share.ok')}</button>
        </footer>
      </form>
    </Modal>
  );
}
