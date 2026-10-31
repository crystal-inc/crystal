import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';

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
      className='pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-lg bg-app-control p-0.5'
    >
      {(['design', 'code'] as const).map((value) => (
        <button
          key={value}
          type='button'
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={`h-7 rounded-md px-2.5 text-label ${mode === value ? 'bg-app-surface text-foreground shadow-sm' : 'text-app-label-muted hover:text-foreground'}`}
        >
          {value === 'design' ? 'Design' : 'Code'}
        </button>
      ))}
    </div>
  );
}
