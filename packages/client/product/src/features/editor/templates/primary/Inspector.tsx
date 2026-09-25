import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { PrimaryPropertiesPanel } from './PropertiesPanel';

/**
 * The editor-owned contents of the global right-panel surface. AppShell owns
 * positioning, clipping, radius, background, and elevation.
 */
export function InspectorContent() {
  return (
    <ReactProfilerBoundary id='inspector'>
      <PrimaryPropertiesPanel />
    </ReactProfilerBoundary>
  );
}
