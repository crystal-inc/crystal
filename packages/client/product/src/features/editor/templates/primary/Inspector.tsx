import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Panel, usePanelContext } from '@/shared/panel';
import { PrimaryPropertiesPanel } from './PropertiesPanel';
import { INSPECTOR_MODULE_RADIUS } from './shell/metrics';

/**
 * The right-hand inspector's vertical module stack. AppShell composes the
 * editor-only zoom control and panel toggle above it. Each module is a
 * `FloatingContainer` — the same opaque card the view/zoom menu uses — so the
 * stack keeps one surface language. Properties takes the remainder.
 */
export function InspectorContent() {
  const { state } = usePanelContext();

  return (
    <Panel.Stack>
      {!state.collapsed && (
        <FloatingContainer
          as='div'
          radius={INSPECTOR_MODULE_RADIUS}
          className='relative z-40 flex min-h-0 flex-1 flex-col'
        >
          <PrimaryPropertiesPanel />
          <Panel.ResizeHandle />
        </FloatingContainer>
      )}
    </Panel.Stack>
  );
}
