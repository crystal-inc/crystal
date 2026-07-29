import { Panel } from '@/shared/panel';
import { PrimaryPropertiesPanel } from './PropertiesPanel';

/**
 * The editor-owned contents of the global right-panel surface. AppShell owns
 * positioning, clipping, radius, background, and elevation.
 */
export function InspectorContent() {
  return (
    <>
      <PrimaryPropertiesPanel />
      <Panel.ResizeHandle />
    </>
  );
}
