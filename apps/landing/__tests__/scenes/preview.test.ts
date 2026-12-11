import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSceneClock,
  type SceneDefinition,
} from '../../scenes/kit/runtime/clock';
import { mountPreview } from '../../scenes/kit/runtime/preview';

function setup() {
  const scene: SceneDefinition = {
    id: 'test',
    duration: 10000,
    still: 5000,
    loop: true,
    labels: { reading: 2500, done: 7500 },
    render: vi.fn(),
  };
  const clock = createSceneClock(scene, {
    requestFrame: () => 1,
    cancelFrame: () => undefined,
    animations: () => [],
    startOf: () => 0,
  });
  const host = document.createElement('div');
  document.body.append(host);
  mountPreview(clock, scene, host);
  return { clock, host };
}

const range = (host: HTMLElement) =>
  host.querySelector<HTMLInputElement>(
    'input[type="range"][aria-label="Scene time"]',
  )!;

describe('scene preview', () => {
  afterEach(() => document.body.replaceChildren());

  it('dragging the range seeks the clock', () => {
    const { clock, host } = setup();
    const input = range(host);
    input.value = '4200';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(clock.time).toBe(4200);
  });

  it('one marker per label at its fraction', () => {
    const { host } = setup();
    const markers = host.querySelectorAll<HTMLButtonElement>(
      '[data-scene-marker]',
    );
    expect(Array.from(markers, (marker) => marker.title)).toEqual([
      'reading',
      'done',
    ]);
    expect(markers[0]!.style.left).toBe('25%');
  });

  it('clicking a marker seeks to its time', () => {
    const { clock, host } = setup();
    host.querySelector<HTMLButtonElement>('[title="done"]')!.click();
    expect(clock.time).toBe(7500);
  });

  it('readout follows ticks', () => {
    const { clock, host } = setup();
    clock.seek(65432);
    clock.seek(3250);
    expect(host.querySelector('output')!.textContent).toBe('00:03.250');
    expect(range(host).value).toBe('3250');
  });

  it('speed select calls setRate', () => {
    const { clock, host } = setup();
    const setRate = vi.spyOn(clock, 'setRate');
    const select = host.querySelector<HTMLSelectElement>(
      'select[aria-label="Speed"]',
    )!;
    select.value = '0.25';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(setRate).toHaveBeenCalledWith(0.25);
  });

  it('the play button toggles playback', () => {
    const { clock, host } = setup();
    const button = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Play"]',
    )!;
    button.click();
    expect(clock.playing).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Pause');
    button.click();
    expect(clock.playing).toBe(false);
  });
});
