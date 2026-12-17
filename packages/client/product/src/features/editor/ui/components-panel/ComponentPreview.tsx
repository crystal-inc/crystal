import { Component, ExternalLink } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  FloatingFocusManager,
  OverlayPortal,
  Tooltip,
  useOverlay,
} from '@repo/ui-kit/overlays';
import { useComponentPreview } from '@/features/editor/core/hooks/useComponentPreview';
import type { DocumentComponentEntry } from '@/features/editor/core/components/documentComponents';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import {
  EDITOR_PREVIEW_CLASS,
  EDITOR_PREVIEW_GAP,
  EditorPreviewStage,
  PREVIEW_ACTION_CLASS,
} from '@/shared/app-shell/sidebar/EditorPreview';
import { countNoun } from '@/shared/utils/countNoun';
import type { ComponentItemActions } from './ComponentItem';

interface ComponentPreviewProps extends Pick<
  ComponentItemActions,
  'onInsert' | 'onReveal'
> {
  readonly entry: DocumentComponentEntry;
  readonly trigger: HTMLElement;
  onClose(): void;
}

export function ComponentPreview({
  entry,
  trigger,
  onInsert,
  onReveal,
  onClose,
}: ComponentPreviewProps) {
  const { thumbnail, controls, variantId } = useComponentPreview(entry);
  const { nodeId, setFloating, floatingStyles, context, getFloatingProps } =
    useOverlay({
      open: true,
      onOpenChange: (open) => {
        if (!open) onClose();
      },
      anchor: trigger,
      trigger,
      placement: 'right-start',
      gap: EDITOR_PREVIEW_GAP,
      role: 'dialog',
    });
  return (
    <OverlayPortal nodeId={nodeId}>
      <FloatingFocusManager context={context} modal={false}>
        <div
          ref={setFloating}
          style={floatingStyles}
          {...getFloatingProps()}
          aria-label='Component preview'
          className={EDITOR_PREVIEW_CLASS}
        >
          <EditorPreviewStage>
            {thumbnail ? (
              <img
                src={thumbnail}
                alt=''
                draggable={false}
                className='max-h-full max-w-full object-contain'
                {...REPLAY_PRIVATE}
              />
            ) : (
              <Component size={24} strokeWidth={1.5} />
            )}
          </EditorPreviewStage>
          <div className='flex h-[54px] items-center gap-2 pt-3 pr-1 pb-1 pl-2.5'>
            <div className='min-w-0 flex-1' {...REPLAY_PRIVATE}>
              <h3 className='truncate text-[13px] leading-5 font-medium text-[var(--editor-list-emphasis)]'>
                {entry.label}
              </h3>
              <p className='truncate'>
                {entry.folder ?? entry.pageName} ·{' '}
                {countNoun(entry.usageCount, 'instance')}
              </p>
            </div>
            {entry.revealable && (
              <Tooltip label='Go to main component'>
                <button
                  type='button'
                  aria-label='Go to main component'
                  className='grid size-[30px] cursor-pointer place-items-center rounded-[6px] hover:bg-app-control-hover'
                  onClick={() => {
                    onClose();
                    onReveal(entry);
                  }}
                >
                  <ExternalLink size={16} aria-hidden strokeWidth={1.5} />
                </button>
              </Tooltip>
            )}
          </div>
          {controls.length > 0 && (
            <div className='flex flex-col gap-1.5 py-[23px] pr-1 pl-2.5'>
              {controls.map(({ id, name, value, options, onChange }) => (
                <div key={id} className='flex h-[30px] items-center gap-2'>
                  <span
                    title={name}
                    className='w-12 shrink-0 truncate'
                    {...REPLAY_PRIVATE}
                  >
                    {name}
                  </span>
                  {options.length <= 3 &&
                  options.every((option) => option.label.length <= 10) ? (
                    <SegmentedControl
                      ariaLabel={name}
                      value={value}
                      onChange={onChange}
                      options={options.map((option) => ({
                        ...option,
                        ariaLabel: option.label,
                        content: (
                          <span className='truncate' {...REPLAY_PRIVATE}>
                            {option.label}
                          </span>
                        ),
                      }))}
                      className='h-[30px] min-w-0 flex-1 rounded-[8px] p-0.5 [--panel-input-bg:var(--app-shell-bg)] [&>button]:h-full [&>button]:rounded-[6px] [&>button]:px-1 [&>button]:text-[12px] [&>button]:font-normal [&>button]:transition-none [&>button]:text-[var(--editor-list-text)] [&>button[aria-pressed=true]]:bg-[var(--app-split-tray-bg)] [&>button[aria-pressed=true]]:font-medium [&>button[aria-pressed=true]]:text-[var(--editor-list-emphasis)] [&>button[aria-pressed=true]]:[box-shadow:var(--app-split-pane-shadow)]'
                    />
                  ) : (
                    <Select
                      value={value}
                      aria-label={name}
                      options={options}
                      onChange={onChange}
                      menuZIndex={60}
                      className='min-w-0 flex-1'
                    />
                  )}
                </div>
              ))}
            </div>
          )}
          <button
            type='button'
            disabled={!variantId}
            className={PREVIEW_ACTION_CLASS}
            onClick={() => {
              onClose();
              onInsert(entry, variantId);
            }}
          >
            Insert
          </button>
        </div>
      </FloatingFocusManager>
    </OverlayPortal>
  );
}
