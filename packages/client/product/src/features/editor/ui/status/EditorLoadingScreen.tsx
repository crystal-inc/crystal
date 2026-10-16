import { EditorStatusFrame } from './EditorStatusFrame';

export function EditorLoadingScreen({
  onBack,
  message = 'Opening file…',
}: {
  readonly onBack: () => void;
  readonly message?: string;
}) {
  return (
    <EditorStatusFrame onBack={onBack}>
      <div className='absolute inset-0 flex items-center justify-center px-6'>
        <p role='status' className='text-title text-foreground-muted'>
          {message}
        </p>
      </div>
    </EditorStatusFrame>
  );
}
