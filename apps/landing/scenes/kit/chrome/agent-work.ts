/**
 * The agent at work, as the editor's window says it outside the canvas: on the
 * open page's tab and the open chat's, and at the end of the chat's row in the
 * sidebar (chrome/window.jsx).
 */
export function mountAgentWork(doc: Document): (working: boolean) => void {
  const tabs = Array.from(
    doc.querySelectorAll<HTMLElement>('.page-tab:has(.agent-page-loader)'),
  );
  const marks = Array.from(
    doc.querySelectorAll<HTMLElement>('[data-agent-work]'),
  );
  return (working) => {
    tabs.forEach((tab) => {
      tab.dataset.working = String(working);
    });
    marks.forEach((mark) => {
      mark.hidden = !working;
    });
  };
}
