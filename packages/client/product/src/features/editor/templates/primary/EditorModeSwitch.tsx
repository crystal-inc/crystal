import { Code, PenTool } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';
import { TOP_BAR_BUTTON_HOVER_CLASS_NAME } from './topBarStyles';
import './editorModeSwitch.css';

export function EditorModeSwitch({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange(mode: EditorMode): void;
}) {
  return (
    <>
      <div
        role='group'
        aria-label='Editor mode'
        data-mode={mode}
        className='editor-mode-switch pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-lg bg-app-control p-0.5'
      >
        {(['design', 'code'] as const).map((value) => (
          <Tooltip key={value} label={value === 'design' ? 'Design' : 'Code'}>
            <button
              type='button'
              aria-label={value === 'design' ? 'Design' : 'Code'}
              aria-pressed={mode === value}
              onClick={() => onChange(value)}
              className={`inline-flex h-7 w-8 items-center justify-center rounded-md ${
                mode === value
                  ? 'bg-app-surface text-foreground shadow-sm'
                  : `text-[var(--page-tab-resource-icon)] transition-colors ${TOP_BAR_BUTTON_HOVER_CLASS_NAME}`
              }`}
            >
              {value === 'design' ? (
                <PenTool size={16} strokeWidth={1.75} aria-hidden='true' />
              ) : (
                <Code size={16} strokeWidth={1.75} aria-hidden='true' />
              )}
            </button>
          </Tooltip>
        ))}
      </div>
      <div className='editor-mode-select pointer-events-auto shrink-0 rounded-lg bg-app-control px-2.5'>
        <Select
          aria-label='Editor mode'
          value={mode}
          options={[
            { value: 'design', label: 'Design' },
            { value: 'code', label: 'Code' },
          ]}
          onChange={(value) => {
            if (value === 'design' || value === 'code') onChange(value);
          }}
          appearance='plain'
          menuSurface='floating'
          menuMinWidth={120}
          className='h-8 text-label text-foreground'
        />
      </div>
    </>
  );
}
