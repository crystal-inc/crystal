import { useState, type ClipboardEvent } from 'react';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import { FORM_TEXT_AREA_CLASS } from '@/shared/components/form/fields';
import { isPaperClipboard, paperClipboardNames } from '../paper/paperClipboard';

interface Props {
  onClose(): void;
  /** Answers whether the import started; the dialog stays open when it did not. */
  onImport(design: File): Promise<boolean>;
}

/** Asks for a design copied in Paper: its layers, shown here by name, or its code. */
export function PaperPasteDialog({ onClose, onImport }: Props) {
  const [text, setText] = useState('');
  /** The pasted layers the text stands for, until it is edited. */
  const [layers, setLayers] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const showLayers = (html: string) => {
    setLayers(html);
    setText(layerNames(html).join(', ') || 'Paper design');
  };
  const paste = (event: ClipboardEvent) => {
    const html = event.clipboardData.getData('text/html');
    if (isPaperClipboard(html)) {
      event.preventDefault();
      showLayers(html);
      return;
    }
    // WebKit drops the layers from a page's paste and leaves only their ids.
    const plain = event.clipboardData.getData('text/plain');
    const readHtml = getOptionalClientHost()?.files.readClipboardHtml;
    if (!readHtml || !plain.startsWith('Node IDs:')) return;
    event.preventDefault();
    void readHtml()
      .catch(() => null)
      .then((native) =>
        native && isPaperClipboard(native)
          ? showLayers(native)
          : setText(plain),
      );
  };
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const name = (layers && layerNames(layers)[0]) || 'Paper import';
    // The design goes the way a picked file does; a failure to start is a toast.
    const started = await onImport(
      new File([layers ?? text], name, { type: 'text/plain' }),
    );
    setBusy(false);
    if (started) onClose();
  };

  return (
    <DashboardFormDialog
      title='Import from Paper'
      hint='In Paper, select a frame, press ⌘C (Copy) and paste it here. Code from ⌥R (Copy as React CSS) works too.'
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        <DashboardSubmitButton disabled={!text.trim()} busy={busy}>
          Import
        </DashboardSubmitButton>
      }
    >
      <textarea
        autoFocus
        aria-label='Design copied from Paper'
        className={`${FORM_TEXT_AREA_CLASS} h-36 resize-none font-mono`}
        spellCheck={false}
        value={text}
        disabled={busy}
        onPaste={paste}
        onChange={(event) => {
          setLayers(null);
          setText(event.target.value);
        }}
      />
    </DashboardFormDialog>
  );
}

/** Unreadable layers have no names; importing them says what is wrong. */
function layerNames(html: string): string[] {
  try {
    return paperClipboardNames(html);
  } catch {
    return [];
  }
}
