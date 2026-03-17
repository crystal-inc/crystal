const isMac = navigator.platform.startsWith('Mac')

function App() {
  return (
    <div className="flex flex-col h-screen">
      {isMac && (
        <div
          className="h-8 w-full shrink-0"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      <p className="text-blue-500">Hello World</p>
    </div>
  )
}

export default App
