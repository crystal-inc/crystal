/**
 * The author's scrubber, mounted on `?preview`: play / pause, a time range
 * with a marker per labelled moment, a readout and playback speed. It only
 * drives the scene clock, so what it shows is exactly what capture records.
 */
import type { SceneClock, SceneDefinition } from './clock';
import './preview.css';

const SPEEDS = [0.25, 0.5, 1, 2];

/** `mm:ss.mmm` */
function formatTime(ms: number): string {
  const whole = Math.round(ms);
  const minutes = String(Math.floor(whole / 60000)).padStart(2, '0');
  const seconds = String(Math.floor((whole % 60000) / 1000)).padStart(2, '0');
  return `${minutes}:${seconds}.${String(whole % 1000).padStart(3, '0')}`;
}

function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  attributes: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const node = Object.assign(doc.createElement(tag), props);
  Object.entries(attributes).forEach(([name, value]) =>
    node.setAttribute(name, value),
  );
  return node;
}

export function mountPreview(
  clock: SceneClock,
  scene: SceneDefinition,
  host: HTMLElement,
): () => void {
  const doc = host.ownerDocument;
  const bar = element(doc, 'div', { className: 'scene-preview' });
  const toggle = element(doc, 'button', {
    type: 'button',
    className: 'scene-preview-toggle',
  });
  const track = element(doc, 'div', { className: 'scene-preview-track' });
  const range = element(
    doc,
    'input',
    { type: 'range', min: '0', max: String(scene.duration), step: '1' },
    { 'aria-label': 'Scene time' },
  );
  const readout = element(doc, 'output', { className: 'scene-preview-time' });
  const speed = element(doc, 'select', {}, { 'aria-label': 'Speed' });
  SPEEDS.forEach((rate) =>
    speed.append(
      element(doc, 'option', {
        value: String(rate),
        textContent: `${rate}×`,
        selected: rate === 1,
      }),
    ),
  );

  track.append(range);
  for (const [name, at] of Object.entries(scene.labels)) {
    const marker = element(
      doc,
      'button',
      { type: 'button', title: name, className: 'scene-preview-marker' },
      { 'data-scene-marker': '', 'aria-label': `Go to ${name}` },
    );
    marker.style.left = `${(at / scene.duration) * 100}%`;
    marker.addEventListener('click', () => clock.seek(at));
    track.append(marker);
  }

  const syncToggle = () => {
    const label = clock.playing ? 'Pause' : 'Play';
    toggle.setAttribute('aria-label', label);
    toggle.textContent = clock.playing ? '❚❚' : '▶';
  };
  const show = (t: number) => {
    range.value = String(Math.round(t));
    readout.textContent = formatTime(t);
    syncToggle();
  };

  toggle.addEventListener('click', () => {
    if (clock.playing) clock.pause();
    else clock.play();
    syncToggle();
  });
  range.addEventListener('input', () => {
    clock.pause();
    clock.seek(Number(range.value));
  });
  speed.addEventListener('change', () => clock.setRate(Number(speed.value)));

  bar.append(toggle, track, readout, speed);
  host.append(bar);
  const stop = clock.onTick(show);
  show(clock.time);

  return () => {
    stop();
    bar.remove();
  };
}
