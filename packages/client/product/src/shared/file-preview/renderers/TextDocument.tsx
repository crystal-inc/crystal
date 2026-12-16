import { useMemo } from 'react';
import { decodePreviewText } from '../decodePreviewText';
import { MarkdownContent } from '@/shared/markdown/MarkdownContent';
import {
  DocumentSurface,
  FailedPreview,
  LoadingPreview,
  type DocumentRendererProps,
} from '../DocumentSurface';
import { usePreviewBytes } from '../queries/usePreviewBytes';

export default function TextDocument({
  kind,
  ...props
}: DocumentRendererProps & { kind?: string }) {
  const query = usePreviewBytes(props.src);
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
  if (text === null) return <LoadingPreview onClose={props.onClose} />;
  return (
    <DocumentSurface onClose={props.onClose} flow='pages'>
      <div
        className='bg-app-surface p-4 text-foreground'
        style={{ minHeight: 'inherit', fontSize: '1rem', lineHeight: 1.5 }}
      >
        {kind === 'markdown' ? (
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
