import {
  usePrototypePlay,
  useToolShortcuts,
  useActiveTool,
  usePendingDrop,
} from '@/features/editor/core/hooks';
import { usePrototypePlayShortcut } from '@/features/editor/core/hooks/usePrototypePlayShortcut';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { EditorToolBar } from './EditorToolBar';
import { PrototypePlayerBar } from './PrototypePlayerBar';

export function PrimaryToolbar() {
  const samplingEditor = useToolShortcuts();
  usePrototypePlayShortcut();
  const { activeTool } = useActiveTool();
  const { pendingDrop } = usePendingDrop();
  const { playing } = usePrototypePlay();

  return (
    <ReactProfilerBoundary id='toolbar'>
      {samplingEditor.target && (
        <TokenEditorPopover
          key={samplingEditor.target.key}
          target={samplingEditor.target}
          onClose={() => {
            void samplingEditor.close();
          }}
          registerFlush={samplingEditor.registerFlush}
        />
      )}
      <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
        <div className='relative'>
          {pendingDrop ? (
            <div
              className='pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg px-3 py-1.5 text-section-label text-foreground'
              style={{
                background: 'var(--panel-bg)',
                border: '0.5px solid var(--panel-border)',
              }}
            >
              Click where you want to place · Escape to cancel
            </div>
          ) : null}
          {playing ? <PrototypePlayerBar /> : <EditorToolBar />}
        </div>
      </Toolbar.Provider>
    </ReactProfilerBoundary>
  );
}
