import Canvas from './editor/canvas';
import Toolbar from './editor/toolbar';
import SettingsPanel from './editor/settings';
import PropertiesPanel from './editor/properties';

const isMac = navigator.platform.startsWith('Mac');

function App() {
  return (
    <div className='flex flex-col h-screen'>
      {isMac && (
        <div
          className='absolute top-0 h-8 w-full shrink-0'
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <main className='flex w-full h-full overflow-hidden'>
        <Canvas />
        <PropertiesPanel />
        <SettingsPanel />
      </main>
      <Toolbar />
    </div>
  );
}

export default App;
