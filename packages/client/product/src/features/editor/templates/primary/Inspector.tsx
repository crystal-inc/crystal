import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { MainCanvasScope } from './MainCanvasScope';
import { PrimaryPropertiesPanel } from './PropertiesPanel';

/** What the inspector's column holds: the properties of the main canvas's selection. */
export function InspectorContent() {
  return (
    <ReactProfilerBoundary id='inspector'>
      <MainCanvasScope>
        <PrimaryPropertiesPanel />
      </MainCanvasScope>
    </ReactProfilerBoundary>
  );
}
