'use client';

import {
  useCallback,
  useId,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { format } from '../../content/i18n/copy-type';
import { useCopy } from '../../i18n/locale-context';
import { Chevron } from '../chevron';
import { ProviderMark } from '../provider-marks';
import { useDismiss } from '../use-dismiss';

/** How long the button says what came of a copy before it offers it again. */
const OUTCOME_MS = 2000;

/** What the button says: what it does, then what came of it. */
type ButtonLabel = 'copy' | 'copied' | 'failed';

async function fetchMarkdown(href: string): Promise<Blob> {
  const response = await fetch(href);
  if (!response.ok) throw new Error(`${href}: ${response.status}`);
  return new Blob([await response.text()], { type: 'text/plain' });
}

/** Copies the page's Markdown, and says for a moment how it went. */
function useCopyMarkdown(href: string) {
  const [label, setLabel] = useState<ButtonLabel>('copy');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const settle = (outcome: ButtonLabel) => {
    clearTimeout(timer.current);
    setLabel(outcome);
    timer.current = setTimeout(() => setLabel('copy'), OUTCOME_MS);
  };
  const copyMarkdown = async () => {
    try {
      // Safari takes a copy only within the click, so the clipboard gets the
      // text still on its way rather than waiting for it.
      const markdown = fetchMarkdown(href);
      await Promise.all([
        markdown,
        navigator.clipboard.write([
          new ClipboardItem({ 'text/plain': markdown }),
        ]),
      ]);
      settle('copied');
    } catch {
      settle('failed');
    }
  };

  return { label, copyMarkdown };
}

function CopyIcon(): JSX.Element {
  return (
    <svg aria-hidden='true' fill='none' viewBox='0 0 16 16'>
      <rect
        height='8'
        rx='2'
        stroke='currentColor'
        strokeWidth='1.3'
        width='8'
        x='5.5'
        y='5.5'
      />
      <path
        d='M10.5 5.5v-1a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h1'
        stroke='currentColor'
        strokeWidth='1.3'
      />
    </svg>
  );
}

function CheckIcon(): JSX.Element {
  return (
    <svg aria-hidden='true' fill='none' viewBox='0 0 16 16'>
      <path
        d='m3.5 8.5 3 3 6-7'
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth='1.3'
      />
    </svg>
  );
}

function PageIcon(): JSX.Element {
  return (
    <svg aria-hidden='true' fill='none' viewBox='0 0 16 16'>
      <path
        d='M9 2.5H5A1.5 1.5 0 0 0 3.5 4v8A1.5 1.5 0 0 0 5 13.5h6a1.5 1.5 0 0 0 1.5-1.5V6L9 2.5Zm0 0V6h3.5M6 8.75h4M6 11h2.5'
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth='1.3'
      />
    </svg>
  );
}

/**
 * For a reader who takes the page to their own AI chat: the button copies it
 * as Markdown, the menu beside it opens that Markdown, or a chat that already
 * asks for it by its address.
 */
export function CopyPage({
  markdownHref,
  markdownUrl,
}: {
  /** The page's Markdown, on this site. */
  markdownHref: string;
  /** The same Markdown's public address, which a chat can open. */
  markdownUrl: string;
}): JSX.Element {
  const copy = useCopy().docs.copyPage;
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { connect, onBlur } = useDismiss(close);
  const { label, copyMarkdown } = useCopyMarkdown(markdownHref);
  const prompt = encodeURIComponent(format(copy.prompt, { url: markdownUrl }));

  const row = (href: string, icon: ReactNode, text: string) => (
    <a
      className='nav-dropdown-link'
      href={href}
      onClick={close}
      rel='noopener'
      target='_blank'
    >
      <span aria-hidden='true'>{icon}</span>
      {text}
    </a>
  );

  return (
    <div
      className='doc-copy'
      data-open={open || undefined}
      onBlur={onBlur}
      ref={connect}
    >
      <button onClick={() => void copyMarkdown()} type='button'>
        {label === 'copied' ? <CheckIcon /> : <CopyIcon />}
        <span
          className='doc-copy-label'
          data-failed={label === 'failed' || undefined}
        >
          <span>{copy[label]}</span>
          {/* Hold both labels' width, so a copy never moves the button. */}
          <span aria-hidden='true'>{copy.copy}</span>
          <span aria-hidden='true'>{copy.copied}</span>
        </span>
      </button>
      <button
        aria-controls={menuId}
        aria-expanded={open}
        aria-label={copy.menuLabel}
        onClick={() => setOpen((current) => !current)}
        type='button'
      >
        <Chevron />
      </button>
      <div className='doc-copy-menu' hidden={!open} id={menuId}>
        {row(markdownHref, <PageIcon />, copy.viewMarkdown)}
        {row(
          `https://claude.ai/new?q=${prompt}`,
          <ProviderMark name='claude' />,
          copy.openInClaude,
        )}
        {row(
          `https://chatgpt.com/?hints=search&q=${prompt}`,
          <ProviderMark name='chatgpt' />,
          copy.openInChatGpt,
        )}
      </div>
      <span className='sr-only' role='status'>
        {label === 'copy' ? '' : copy[label]}
      </span>
    </div>
  );
}
