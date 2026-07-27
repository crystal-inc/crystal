import { Panel } from '@/features/editor/ui/panel';
import { InspectorControls } from './InspectorControls';
import { PrimaryPropertiesPanel } from './PropertiesPanel';

/**
 * The right inspector: a floating control row plus a vertical stack of modules.
 * `Panel.Stack` owns the column geometry so each module only has to say how
 * much height it wants — Properties takes the remainder.
 */
export function PrimaryInspector() {
  return (
    <>
      <InspectorControls />
      <Panel.Stack>
        <Panel.Root variant='contained'>
          <PrimaryPropertiesPanel />
          <Panel.ResizeHandle />
        </Panel.Root>
      </Panel.Stack>
    </>
  );
}
