import { Canvas } from '@/features/editor/canvas';
import Toolbar from '@/features/editor/toolbar';
import PropertiesPanel from '@/features/editor/properties';
import LayersPanel from '@/features/editor/layers';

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
