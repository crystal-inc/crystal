import type { Point } from '@repo/engine/geometry';

/** Short-lived canvas-local editor. Its owner owns preview/commit/cancel. */
export class AutoLayoutValueInput {
  private readonly input: HTMLInputElement;
  constructor(options: {
    surface: HTMLElement;
    position: Point;
    value: number;
    preview(value: number): void;
    commit(): void;
    cancel(): void;
  }) {
    const input = document.createElement('input');
    this.input = input;
    input.type = 'number';
    input.step = 'any';
    input.min = '0';
    input.setAttribute('aria-label', 'Auto layout padding');
    input.value = String(options.value);
    Object.assign(input.style, {
      position: 'absolute',
      left: `${options.position.x}px`,
      top: `${options.position.y}px`,
      transform: 'translate(-50%, -100%)',
      width: '64px',
      zIndex: '1',
    });
    input.addEventListener('pointerdown', (event) => event.stopPropagation());
    input.addEventListener('input', () => {
      if (input.value !== '' && Number.isFinite(input.valueAsNumber))
        options.preview(input.valueAsNumber);
    });
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        if (input.value !== '' && Number.isFinite(input.valueAsNumber))
          options.commit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        options.cancel();
      }
    });
    input.addEventListener('blur', options.cancel);
    options.surface.append(input);
    input.focus();
    input.select();
  }
  destroy(): void {
    this.input.remove();
  }
}
