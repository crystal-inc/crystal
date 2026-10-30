import { useMemo, useState } from 'react';
import { decodePreviewText } from '../decodePreviewText';
import { MarkdownContent } from '@/shared/markdown/MarkdownContent';
import {
  DocumentSurface,
  FailedPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../usePreviewBytes';

export default function TextDocument({
  kind,
  ...props
}: DocumentRendererProps & { kind?: string }) {
  const query = usePreviewBytes(props.src);
  const [scale, setScale] = useState(1);
  const text = useMemo(
    () => (query.data ? decodePreviewText(query.data) : null),
    [query.data],
  );
  if (query.isError || (query.data && text === null))
    return (
      <FailedPreview
        {...props}
        error={
          query.error ??
          new Error('Unsupported text encoding or binary content')
        }
      />
    );
  return (
    <DocumentSurface
      onClose={props.onClose}
      zoom={{
        fitted: scale === 1,
        fit: () => setScale(1),
        zoomIn: () => setScale((value) => Math.min(3, value * 1.25)),
        zoomOut: () => setScale((value) => Math.max(0.5, value / 1.25)),
      }}
    >
      <div
        className='size-full overflow-auto overscroll-contain p-4'
        style={{ fontSize: `${scale}rem`, lineHeight: 1.5 }}
      >
        {text === null ? (
          <p role='status'>Loading preview…</p>
        ) : kind === 'markdown' ? (
          <MarkdownContent
            content={text}
            streaming={false}
            className='inherit-font-size'
          />
        ) : (
          <pre className='whitespace-pre-wrap break-words font-mono'>
            {text}
          </pre>
        )}
      </div>
    </DocumentSurface>
  );
}
