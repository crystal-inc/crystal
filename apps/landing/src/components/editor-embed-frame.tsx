'use client';

import { useCallback, type JSX } from 'react';
import { syncEditorTabChrome } from './editor-tab-sync';

const EMBED_SRC = '/editor-embed.html';
const EMBED_DESIGN_WIDTH = 1200;

export function EditorEmbedFrame({
  className,
  title,
  agent = false,
  loading = 'eager',
}: {
  className: string;
  title: string;
  agent?: boolean;
  loading?: 'eager' | 'lazy';
}): JSX.Element {
  // Publish a numeric scale for browsers that cannot divide CSS lengths.
  // A callback ref owns the observer's setup and teardown with the iframe.
  const measureFrame = useCallback((frame: HTMLIFrameElement | null) => {
    const figure = frame?.parentElement;
    if (!frame || !figure) return;
    let active = true;

    const alignTab = () => {
      if (active && frame.contentDocument)
        syncEditorTabChrome(frame.contentDocument);
    };
    const onLoad = () => {
      alignTab();
      void frame.contentDocument?.fonts?.ready.then(alignTab);
    };

    const applyScale = () => {
      figure.style.setProperty(
        '--embed-scale',
        String(figure.clientWidth / EMBED_DESIGN_WIDTH),
      );
      alignTab();
    };
    frame.addEventListener('load', onLoad);
    onLoad();
    applyScale();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(applyScale);
    observer?.observe(figure);
    return () => {
      active = false;
      frame.removeEventListener('load', onLoad);
      observer?.disconnect();
    };
  }, []);

  return (
    // Same-origin, inert snapshot: the playground updates its real panels.
    <iframe
      aria-hidden='true'
      className={className}
      data-editor-chrome=''
      inert
      loading={loading}
      ref={measureFrame}
      src={agent ? '/editor-agent-embed.html' : EMBED_SRC}
      tabIndex={-1}
      title={title}
    />
  );
}
