import { useRef, useState, type ClipboardEvent } from 'react';
import {
  paperClipboardNames,
  readPaperClipboard,
} from '../paper/paperClipboard';

/** A design pasted from Paper: its layers, shown by name, or its code. */
export function usePaperPaste() {
  const [text, setText] = useState('');
  /** The pasted layers the text stands for, until it is edited. */
  const [layers, setLayers] = useState<string | null>(null);
  /** The last change: a clipboard answered after it is not what the user sees any more. */
  const change = useRef(0);

  const write = (next: string, html: string | null = null) => {
    change.current += 1;
    setText(next);
    setLayers(html);
  };
  const showLayers = (html: string) =>
    write(layerNames(html).join(', ') || 'Paper design', html);

  /** Takes the paste when it is a Paper design; answers whether it did. */
  const paste = (event: ClipboardEvent): boolean => {
    const plain = event.clipboardData.getData('text/plain');
    const html = readPaperClipboard({
      html: event.clipboardData.getData('text/html'),
      plain,
    });
    if (html === null) return false;
    event.preventDefault();
    if (typeof html === 'string') {
      showLayers(html);
      return true;
    }
    write(plain);
    const asked = change.current;
    void html.then((native) => {
      if (native && change.current === asked) showLayers(native);
    });
    return true;
  };

  return {
    text,
    /** The names stand for the pasted layers, so they are not text to edit. */
    isLayers: layers !== null,
    write: (next: string) => write(next),
    paste,
    /** The design as a file, the way a picked one goes. */
    file: () =>
      new File(
        [layers ?? text],
        (layers && layerNames(layers)[0]) || 'Paper import',
        { type: 'text/plain' },
      ),
  };
}

/** Unreadable layers have no names; importing them says what is wrong. */
function layerNames(html: string): string[] {
  try {
    return paperClipboardNames(html);
  } catch {
    return [];
  }
}
