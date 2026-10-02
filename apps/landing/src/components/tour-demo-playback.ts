import { syncEditorPanels } from './editor-panel-sync';

export type TourDemoMode = 'agent' | 'autocomplete';

const AGENT_STEPS = [
  'Planning the layout',
  'Creating the capsule',
  'Adding the overview tab',
  'Adding the activity tab',
  'Adding the settings tab',
  'Refining the active state',
  'Your navigation is ready',
];

/** Drive only the captured product UI; no agent service runs on the landing. */
export function syncTourDemo(
  doc: Document,
  mode: TourDemoMode,
  phase: number,
): void {
  const names =
    mode === 'agent'
      ? ['Project navigation', 'Overview', 'Activity', 'Settings'].slice(
          0,
          Math.min(phase, 4),
        )
      : [
          'Project navigation',
          'Overview',
          'Activity',
          ...(phase >= 4 ? ['Settings'] : []),
        ];

  syncEditorPanels(
    doc,
    names.map((name, index) => ({
      id: index + 1,
      name,
      labelX: 0,
      labelY: 0,
      labelW: 556,
      labelH: 82,
    })),
    null,
    '#ffffff',
  );

  if (mode === 'autocomplete') return;

  const finished = phase === 6;
  const activity = doc.querySelector<HTMLElement>(
    '[data-agent-activity-status]',
  );
  activity?.setAttribute(
    'data-agent-activity-status',
    finished ? 'completed' : 'in-progress',
  );
  const label = activity?.querySelector<HTMLElement>('[title]');
  if (label) {
    label.textContent = AGENT_STEPS[phase]!;
    label.title = AGENT_STEPS[phase]!;
  }
  activity
    ?.querySelector('.activity-dot')
    ?.toggleAttribute('data-active', !finished);
  const template = doc.querySelector<HTMLTemplateElement>(
    finished ? '#landing-completed-composer' : '#landing-working-composer',
  );
  const composer = doc.querySelector('#editor-ai-chat-composer');
  if (template && composer)
    composer.replaceWith(template.content.cloneNode(true));
}

/** One timeline per mounted scene; frame reloads restart it and cleanup stops it. */
export function connectTourDemo(
  frame: HTMLIFrameElement,
  mode: TourDemoMode,
  onPhase: (phase: number) => void,
): () => void {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const clear = () => {
    timers.forEach(clearTimeout);
    timers.clear();
  };
  const schedule = (callback: () => void, delay: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delay);
    timers.add(timer);
  };
  const start = () => {
    clear();
    const doc = frame.contentDocument;
    if (!doc?.querySelector('[data-work-surface-frame]')) return;
    const apply = (phase: number) => {
      syncTourDemo(doc, mode, phase);
      onPhase(phase);
    };
    if (motion.matches) {
      apply(mode === 'agent' ? 6 : 4);
      return;
    }
    const run = () => {
      const beats =
        mode === 'agent'
          ? [0, 850, 1900, 3000, 4100, 5200, 6500]
          : [0, 900, 2000, 3800, 4250];
      apply(0);
      beats
        .slice(1)
        .forEach((delay, index) => schedule(() => apply(index + 1), delay));
      schedule(run, mode === 'agent' ? 14000 : 10000);
    };
    run();
  };
  frame.addEventListener('load', start);
  motion.addEventListener('change', start);
  start();
  return () => {
    clear();
    frame.removeEventListener('load', start);
    motion.removeEventListener('change', start);
  };
}
