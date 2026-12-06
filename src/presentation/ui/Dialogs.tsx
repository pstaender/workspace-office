// Presentation's dialogs: Rename Slide (sd's SvxNameDialog with STR_TITLE_RENAMESLIDE) and Go to
// Slide (sd/uiconfig/simpress/ui/gotopagedialog.ui); the rest are the shell's.
import type { FormEvent, ReactNode } from 'react';
import type { Controller } from '../controller.ts';
import { Actions, Field, Modal, ShellDialogs } from '@shell/ui/Dialogs.tsx';
import { SdResId } from '@lo/sd/source/ui/app/sdmod.ts';
import { STR_DESC_RENAMESLIDE, STR_GOTO_SLIDE_DLG_TITLE, STR_TITLE_RENAMESLIDE, STR_WARN_PAGE_EXISTS } from '@lo/sd/inc/strings.ts';
import { t } from '@shell/i18n.ts';

/** A dialog with a form; submit returns whether to close. */
function FormDialog({ c, title, children, onSubmit }: { c: Controller; title: string; children: ReactNode; onSubmit: (f: FormData) => boolean | void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (onSubmit(new FormData(e.currentTarget)) === false) return;
    c.setDialog(null);
    c.focusEditor();
  };
  return (
    <Modal c={c} title={title}>
      <form onSubmit={submit}>
        {children}
        <Actions c={c} />
      </form>
    </Modal>
  );
}

/** Slide > Rename Slide: a name no other slide has (DrawViewShell's RenameSlide, IsValidSlideName). */
function RenameSlide({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={SdResId(STR_TITLE_RENAMESLIDE)} onSubmit={(f) => {
      const name = String(f.get('name') ?? '').trim();
      if (!c.renameSlide(name)) { c.setMessage(SdResId(STR_WARN_PAGE_EXISTS)); return false; }
    }}>
      <Field label={SdResId(STR_DESC_RENAMESLIDE)}><input name="name" data-testid="rename-slide" defaultValue={c.slide().GetName()} autoFocus onFocus={(e) => e.currentTarget.select()} /></Field>
    </FormDialog>
  );
}

/** Slide > Navigate > To Slide: a slide by its number. */
function GotoSlide({ c }: { c: Controller }) {
  return (
    <FormDialog c={c} title={SdResId(STR_GOTO_SLIDE_DLG_TITLE)} onSubmit={(f) => {
      const n = parseInt(String(f.get('slide')), 10);
      if (!(n >= 1 && n <= c.slideCount())) return false;
      c.setCurrentSlide(n - 1);
    }}>
      <Field label={t('presentation.gotoSlide', { count: c.slideCount() })}>
        <input name="slide" type="number" min={1} max={c.slideCount()} data-testid="goto-slide" defaultValue={c.curPage + 1} autoFocus onFocus={(e) => e.currentTarget.select()} />
      </Field>
    </FormDialog>
  );
}

export function Dialogs({ c }: { c: Controller }) {
  switch (c.dialog) {
    case 'renameslide': return <RenameSlide c={c} />;
    case 'gotoslide': return <GotoSlide c={c} />;
    default: return <ShellDialogs c={c} />;
  }
}
