import { Code, PenTool } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { Tooltip } from '@repo/ui-kit/overlays';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';
import { CompactSwitchTrack } from '@/features/editor/ui/shared/CompactSwitchTrack';
import './editorModeSwitch.css';

const OPTIONS = [
  { value: 'design', label: 'Design' },
  { value: 'code', label: 'Code' },
] satisfies { value: EditorMode; label: string }[];

export function EditorModeSwitch({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange(mode: EditorMode): void;
}) {
  const code = mode === 'code';
  const Icon = code ? Code : PenTool;
  return (
    <>
      <Tooltip label={code ? 'Switch to Design' : 'Switch to Code'}>
        <button
          type='button'
          role='switch'
          aria-label='Code mode'
          aria-checked={code}
          onClick={() => onChange(code ? 'design' : 'code')}
          className='editor-mode-switch pointer-events-auto inline-flex h-[30px] w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none'
        >
          <CompactSwitchTrack
            variant='choice'
            position={code ? 'right' : 'left'}
            icon={<Icon size={8} strokeWidth={2.5} />}
          />
        </button>
      </Tooltip>
      <div className='editor-mode-select pointer-events-auto shrink-0 rounded-[8px] bg-[var(--app-control-well-bg)] px-2.5'>
        <Select
          aria-label='Editor mode'
          value={mode}
          options={OPTIONS}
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
