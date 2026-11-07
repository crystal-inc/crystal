import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';
import './editorModeSwitch.css';

export function EditorModeSwitch({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange(mode: EditorMode): void;
}) {
  return (
    <div
      role='group'
      aria-label='Editor mode'
      data-mode={mode}
      className='editor-mode-switch pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-lg bg-app-control p-0.5'
    >
      {(['design', 'code'] as const).map((value) => (
        <button
          key={value}
          type='button'
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-label ${mode === value ? 'bg-app-surface text-foreground shadow-sm' : 'text-app-label-muted hover:bg-app-control-hover hover:text-foreground'}`}
        >
          {value === 'design' && mode === 'code' ? (
            <span aria-hidden='true' className='editor-mode-switch-back'>
              ←
            </span>
          ) : null}
          {value === 'design' ? 'Design' : 'Code'}
        </button>
      ))}
    </div>
  );
}
