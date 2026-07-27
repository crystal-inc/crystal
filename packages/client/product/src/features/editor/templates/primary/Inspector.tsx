import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Panel } from '@/features/editor/ui/panel';
import { usePanelContext } from '@/features/editor/ui/panel/context/PanelContext';
import { InspectorControls } from './InspectorControls';
import { PrimaryPropertiesPanel } from './PropertiesPanel';
import { INSPECTOR_MODULE_RADIUS } from './shell/metrics';

/**
 * The right-hand inspector: a floating control row plus a vertical stack of
 * modules over the canvas. Each module is a `FloatingContainer` — the same
 * opaque card the view/zoom menu uses — so the stack keeps ONE surface
 * language and a new module only has to say how much height it wants.
 * Properties takes the remainder.
 */
export function Inspector() {
  const { state } = usePanelContext();

  return (
    <>
      <InspectorControls />
      <Panel.Stack>
        {!state.collapsed && (
          <FloatingContainer
            as='aside'
            radius={INSPECTOR_MODULE_RADIUS}
            className='relative z-40 flex min-h-0 flex-1 flex-col'
          >
            <PrimaryPropertiesPanel />
            <Panel.ResizeHandle />
          </FloatingContainer>
        )}
      </Panel.Stack>
    </>
  );
}
