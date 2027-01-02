import { useState } from 'react';
import { Megaphone } from '@repo/ui-kit/icons';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { useFeedbackDraft } from '../core/useFeedbackDraft';
import { FeedbackDialog } from './FeedbackDialog';

/** The sidebar's way to tell us something about the app. */
export function FeedbackRow() {
  const [open, setOpen] = useState(false);
  const draft = useFeedbackDraft();
  return (
    <>
      <SidebarRow
        icon={Megaphone}
        label='Feedback'
        aria-haspopup='dialog'
        onClick={() => setOpen(true)}
      />
      {open ? (
        <FeedbackDialog draft={draft} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
