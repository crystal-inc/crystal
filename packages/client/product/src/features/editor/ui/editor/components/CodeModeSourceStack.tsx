/** Illustrative source objects. Actions and availability belong to CodeModeProjectStart. */
export function CodeModeSourceStack({
  canvasUrl,
}: {
  readonly canvasUrl: string | null;
}) {
  return (
    <div className='code-mode-source-stack' aria-hidden='true'>
      <div className='code-mode-source-stack__local'>
        <div className='code-mode-source-stack__local-back' />
        <div className='code-mode-source-stack__local-window'>
          <div className='code-mode-source-stack__window-bar'>
            <span />
            <span />
            <span />
          </div>
          <span className='code-mode-source-stack__local-title'>
            Local project
          </span>
          <div className='code-mode-source-stack__local-lines'>
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index}>
                <i />
                <span />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className='code-mode-source-stack__canvas'>
        <div className='code-mode-source-stack__canvas-paper'>
          {canvasUrl ? (
            <img src={canvasUrl} alt='' draggable={false} decoding='async' />
          ) : (
            <div className='code-mode-source-stack__canvas-placeholder'>
              <span />
              <span />
              <span />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
