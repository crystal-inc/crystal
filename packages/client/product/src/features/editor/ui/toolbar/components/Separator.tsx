import { useToolbarContext } from '../context/ToolbarContext';

/** Thin visual divider between toolbar groups, orientation-aware. */
export function ToolbarSeparator() {
  const { state } = useToolbarContext();
  const isHorizontal = state.orientation === 'horizontal';
  const isUnifiedHorizontal = isHorizontal && state.variant === 'default';

  return (
    <div
      aria-hidden='true'
      data-toolbar-separator
      className={
        isUnifiedHorizontal
          ? 'mx-1.5 h-8 w-px'
          : isHorizontal
            ? 'mx-1 h-7 w-px'
            : 'my-1 h-px w-7'
      }
      style={{ background: 'var(--panel-separator)' }}
    />
  );
}
