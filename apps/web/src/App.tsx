import Canvas from './editor/canvas';
import Toolbar from './editor/toolbar';

const isMac = navigator.platform.startsWith('Mac');

function App() {
  return (
    <div className='flex flex-col h-screen'>
      {isMac && (
        <div
          className='h-8 w-full shrink-0'
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <main className='flex w-full h-full'>
        <Canvas />
      </main>
      <Toolbar />
    </div>
  );
}

export default App;
