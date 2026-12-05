// Insert > Hyperlink (cui/uiconfig/ui/hyperlinkdialog.ui, reduced to the Internet page's URL and
// text), shared by the apps: Writer inserts an INet attribute, Calc a URL field.
import type { FormEvent } from 'react';
import { t } from '../i18n.ts';
import type { AnyController as Controller } from '../appcontroller.ts';
import { Actions, Field, Modal } from './Dialogs.tsx';

/** As the dialog's protocol handling: a bare host name becomes an https URL, an e-mail address a mailto one. */
export function NormalizeURL(rUrl: string): string {
  const url = rUrl.trim();
  if (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('#')) return url;
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`;
}

export function HyperlinkDialog({ c, url, text, onApply }: { c: Controller; url: string; text: string; onApply: (url: string, text: string) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const aUrl = NormalizeURL(String(f.get('url')));
    if (!aUrl) return;
    c.setDialog(null);
    onApply(aUrl, String(f.get('text')));
  };
  return (
    <Modal c={c} title={t('link.title')}>
      <form method="dialog" onSubmit={submit}>
        <Field label={t('link.url')}><input name="url" type="text" inputMode="url" defaultValue={url} placeholder="https://" autoFocus /></Field>
        <Field label={t('link.text')}><input name="text" type="text" defaultValue={text} /></Field>
        <Actions c={c} />
      </form>
    </Modal>
  );
}
