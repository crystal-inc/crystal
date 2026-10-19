import type { Point } from '@repo/engine/geometry';

/** Short-lived canvas-local editor. Its owner owns preview/commit/cancel. */
export class AutoLayoutValueInput {
  private readonly input: HTMLInputElement;
  private edited = false;
  /** Set once the owner has been told to commit or cancel; later events are inert. */
  private settled = false;
  constructor(options: {
    surface: HTMLElement;
    position: Point;
    value: number;
    /** The field's accessible name: which spacing it edits. */
    ariaLabel: string;
    preview(value: number): void;
    commit(value: number): void;
    cancel(): void;
  }) {
    const input = document.createElement('input');
    this.input = input;
    // A text field like the panel's: WebKit's number input ignores selection
    // and caret editing (select-all, Backspace), so its value can't be replaced.
    input.type = 'text';
    input.inputMode = 'decimal';
    input.setAttribute('aria-label', options.ariaLabel);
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
    const settle = (finish: () => void): void => {
      if (this.settled) return;
      this.settled = true;
      finish();
    };
    input.addEventListener('input', () => {
      this.edited = true;
      const value = this.value();
      if (value !== null) options.preview(value);
    });
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        const value = this.value();
        if (value !== null) settle(() => options.commit(value));
      } else if (event.key === 'Escape') {
        event.preventDefault();
        settle(options.cancel);
      }
    });
    input.addEventListener('blur', () => {
      const value = this.pendingValue();
      settle(() => (value === null ? options.cancel() : options.commit(value)));
    });
    options.surface.append(input);
    input.focus();
    input.select();
  }
  /** The typed value worth keeping on blur, or null when untouched/invalid. */
  pendingValue(): number | null {
    return this.edited ? this.value() : null;
  }
  private value(): number | null {
    const { input } = this;
    const text = input.value.trim();
    const value = Number(text);
    return text !== '' && Number.isFinite(value) ? value : null;
  }
  destroy(): void {
    this.settled = true;
    this.input.remove();
  }
}
