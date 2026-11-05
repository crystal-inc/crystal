/** Illustrative source objects. Actions and availability belong to CodeModeProjectStart. */
export function CodeModeSourceStack({
  canvasName,
  canvasUrl,
}: {
  readonly canvasName: string;
  readonly canvasUrl: string | null;
}) {
  return (
    <div className='code-mode-source-stack' aria-hidden='true'>
      <div className='code-mode-source-stack__repository'>
        <div className='code-mode-source-stack__back-page' />
        <div className='code-mode-source-stack__code-paper'>
          <span className='code-mode-source-stack__paper-title'>
            Repository
          </span>
          <div className='code-mode-source-stack__code-lines'>
            {Array.from({ length: 7 }, (_, index) => (
              <div key={index}>
                <i />
                <span />
                <span />
              </div>
            ))}
          </div>
          <span className='code-mode-source-stack__paper-footer'>GitHub</span>
        </div>
      </div>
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
        <span className='code-mode-source-stack__canvas-label'>
          {canvasName}
        </span>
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
