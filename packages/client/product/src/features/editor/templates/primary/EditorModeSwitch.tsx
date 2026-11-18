import { Code, PenTool } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';
import {
  IconSegmentedControl,
  type IconSegment,
} from '@/shared/components/IconSegmentedControl';
import './editorModeSwitch.css';

const OPTIONS = [
  { value: 'design', label: 'Design', Icon: PenTool },
  { value: 'code', label: 'Code', Icon: Code },
] satisfies IconSegment<EditorMode>[];

export function EditorModeSwitch({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange(mode: EditorMode): void;
}) {
  return (
    <>
      <IconSegmentedControl
        label='Editor mode'
        value={mode}
        options={OPTIONS}
        onChange={onChange}
        className='editor-mode-switch pointer-events-auto'
      />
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
