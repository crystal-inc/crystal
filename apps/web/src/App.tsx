import { Canvas } from './editor/canvas';
import Toolbar from './editor/toolbar';
import PropertiesPanel from './editor/properties';
import LayersPanel from './editor/layers';

const isMac = navigator.platform.startsWith('Mac');

function App() {
  return (
    <div className='relative h-screen overflow-hidden'>
      {isMac && (
        <div
          className='absolute top-0 h-8 w-full shrink-0 z-10'
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <Canvas />
      <LayersPanel />
      <PropertiesPanel />
      <Toolbar />
    </div>
  );
}

export default App;
