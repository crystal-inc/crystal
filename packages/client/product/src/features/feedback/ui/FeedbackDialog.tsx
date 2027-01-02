import {
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { FEEDBACK_LIMITS, type FeedbackKind } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { notify } from '@repo/ui-kit/feedback/notify';
import { ImageIcon } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { cn } from '@repo/ui-kit/utils/cn';
import { AiAttachmentChip } from '@/features/editor/ui/ai/AiAttachmentChip';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { DASHBOARD_BUTTON_SHAPE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import {
  DIALOG_SEGMENTS_CLASS,
  FORM_TEXT_AREA_CLASS,
} from '@/shared/components/form/fields';
import { ImageConversionError } from '@/shared/images/convertImage';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import type { FeedbackDraft } from '../core/useFeedbackDraft';
import { useSendFeedback } from '../mutations/useSendFeedback';

/** What it can be about, each with what is worth writing then. */
const KINDS: readonly {
  value: FeedbackKind;
  label: string;
  placeholder: string;
}[] = [
  {
    value: 'bug',
    label: 'Bug',
    placeholder: 'What happened, and what did you expect?',
  },
  {
    value: 'idea',
    label: 'Idea',
    placeholder: 'What would you like Crystal to do?',
  },
  { value: 'other', label: 'Other', placeholder: 'What’s on your mind?' },
];
const OPEN_PLACEHOLDER = 'An idea, something broken, something you love…';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** One message in the reader's own words, with pictures if they help. */
export function FeedbackDialog({
  draft,
  onClose,
}: {
  draft: FeedbackDraft;
  onClose(): void;
}) {
  const send = useSendFeedback();
  const [tooManyImages, setTooManyImages] = useState(false);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const sending = send.isPending;
  const message = draft.message.trim();

  const addImages = (files: readonly File[]) => {
    setTooManyImages(!draft.addImages(files));
    send.reset();
  };
  const submit = () => {
    if (sending || !message) return;
    send.mutate(
      {
        kind: draft.kind,
        message,
        images: draft.images.map((image) => image.file),
      },
      {
        onSuccess: () => {
          draft.clear();
          notify('Thanks for your feedback!');
          onClose();
        },
      },
    );
  };
  const pickImages = async () => {
    const picked = await pickFilesWithFeedback({
      selection: 'multiple',
      filters: [
        {
          label: 'Images',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
          mediaTypes: IMAGE_TYPES,
        },
      ],
    });
    if (!picked) return;
    try {
      addImages(await Promise.all(picked.map((file) => file.toFile())));
    } catch {
      notify('Could not open this image.', { severity: 'error' });
    }
  };
  const pasteImages = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files].filter((file) =>
      IMAGE_TYPES.includes(file.type),
    );
    if (files.length === 0) return;
    event.preventDefault();
    addImages(files);
  };
  const removeImage = (id: string) => {
    draft.removeImage(id);
    setTooManyImages(false);
    send.reset();
  };
  const sendOnModEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    submit();
  };

  return (
    <DashboardFormDialog
      title='Send feedback'
      busy={sending}
      onClose={onClose}
      onSubmit={submit}
      aside={
        <Button
          variant='ghost'
          disabled={sending}
          icon={<ImageIcon aria-hidden='true' size={16} strokeWidth={1.5} />}
          onClick={() => void pickImages()}
          className={cn(
            DASHBOARD_BUTTON_SHAPE_CLASS,
            '-ml-2 px-2 font-normal text-[var(--editor-list-text)]',
          )}
        >
          Add images
        </Button>
      }
      submit={
        <DashboardSubmitButton busy={sending} disabled={!message}>
          {sending ? 'Sending…' : 'Send'}
        </DashboardSubmitButton>
      }
    >
      <SegmentedControl
        ariaLabel='What it is about'
        className={cn(
          DIALOG_SEGMENTS_CLASS,
          'self-start [&>button]:min-w-[76px]',
        )}
        value={draft.kind}
        onChange={(kind) => {
          draft.setKind(kind);
          messageRef.current?.focus();
        }}
        options={KINDS.map(({ value, label }) => ({
          value,
          content: label,
          disabled: sending,
        }))}
      />
      <textarea
        ref={messageRef}
        autoFocus
        aria-label='Feedback'
        placeholder={
          KINDS.find(({ value }) => value === draft.kind)?.placeholder ??
          OPEN_PLACEHOLDER
        }
        maxLength={FEEDBACK_LIMITS.messageLength}
        value={draft.message}
        disabled={sending}
        onChange={(event) => {
          draft.setMessage(event.target.value);
          if (send.isError) send.reset();
        }}
        onKeyDown={sendOnModEnter}
        onPaste={pasteImages}
        className={cn(
          FORM_TEXT_AREA_CLASS,
          'field-sizing-content max-h-[280px] min-h-[120px] resize-none px-2.5 py-2',
        )}
        {...REPLAY_PRIVATE}
      />
      {draft.images.length > 0 ? (
        <ul
          aria-label='Images'
          className='flex flex-wrap gap-2'
          {...REPLAY_PRIVATE}
        >
          {draft.images.map(({ id, file, previewUrl }) => (
            <AiAttachmentChip
              key={id}
              attachment={{ id, name: file.name, kind: 'image', previewUrl }}
              onRemove={sending ? undefined : removeImage}
            />
          ))}
        </ul>
      ) : null}
      {tooManyImages ? (
        <InlineNotice appearance='surface' severity='error'>
          You can add up to {FEEDBACK_LIMITS.images} images.
        </InlineNotice>
      ) : null}
      {send.isError ? (
        <InlineNotice appearance='surface' severity='error'>
          {send.error instanceof ImageConversionError
            ? send.error.userMessage
            : "Couldn't send feedback. Try again."}
        </InlineNotice>
      ) : null}
    </DashboardFormDialog>
  );
}
