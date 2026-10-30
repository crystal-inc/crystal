import { HtmlExportLimitError } from '@repo/engine/html-export';
import type { BrowserPreviewTheme } from './browserPreviewTheme';

const MAX_VIEWPORT = 16_384;
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const escapeMarkup = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const dimension = (value: number) =>
  Number.isFinite(value)
    ? Math.max(1, Math.min(MAX_VIEWPORT, Math.round(value)))
    : 1;

/** Serialized into the isolated player; keep dependencies inside the function. */
function browserPreviewRuntime() {
  const stage = document.querySelector<HTMLElement>('[data-preview-stage]')!;
  const sizer = document.querySelector<HTMLElement>('[data-preview-size]')!;
  const frame = document.querySelector<HTMLIFrameElement>('iframe')!;
  const mode = document.querySelector<HTMLSelectElement>('#preview-scale')!;
  const width = document.querySelector<HTMLInputElement>('#preview-width')!;
  const height = document.querySelector<HTMLInputElement>('#preview-height')!;
  const autoHeight = document.querySelector<HTMLElement>('[data-auto-height]')!;
  const zoom = document.querySelector<HTMLOutputElement>('output')!;
  let logicalWidth = Number(width.value);
  let fixedHeight = Number(height.value);
  let pending = 0;
  const render = () => {
    const availableWidth = stage.clientWidth;
    const availableHeight = stage.clientHeight;
    if (!availableWidth || !availableHeight) return;
    const scale =
      mode.value === 'actual'
        ? 1
        : mode.value === 'fit-width'
          ? availableWidth / logicalWidth
          : Math.min(
              1,
              availableWidth / logicalWidth,
              availableHeight / fixedHeight,
            );
    const logicalHeight =
      mode.value !== 'fit-viewport'
        ? Math.max(1, Math.min(16384, availableHeight / scale))
        : fixedHeight;
    frame.style.width = `${logicalWidth}px`;
    frame.style.height = `${logicalHeight}px`;
    frame.style.transform = `scale(${scale})`;
    sizer.style.width = `${logicalWidth * scale}px`;
    sizer.style.height = `${logicalHeight * scale}px`;
    height.disabled = mode.value !== 'fit-viewport';
    if (height.disabled || document.activeElement !== height)
      height.value = String(Math.round(logicalHeight));
    autoHeight.hidden = mode.value === 'fit-viewport';
    zoom.value = `${Math.round(scale * 100)}%`;
  };
  const schedule = () => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      render();
    });
  };
  const commit = (input: HTMLInputElement) => {
    const value = Number(input.value);
    if (Number.isFinite(value) && value >= 1 && value <= 16384) {
      if (input === width) logicalWidth = Math.round(value);
      else fixedHeight = Math.round(value);
    }
    width.value = String(logicalWidth);
    height.value = String(fixedHeight);
    schedule();
  };
  for (const input of [width, height]) {
    input.addEventListener('change', () => commit(input));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit(input);
      }
    });
  }
  mode.addEventListener('change', schedule);
  const observer = new ResizeObserver(schedule);
  observer.observe(stage);
  window.addEventListener('resize', schedule);
  render();
}

/** View-only presentation: the child keeps its document, scroll and interaction state. */
export function createBrowserPreviewDocument(input: {
  readonly html: string;
  readonly title: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly theme?: BrowserPreviewTheme;
  readonly maxBytes?: number;
}): string {
  const width = dimension(input.viewport.width);
  const height = dimension(input.viewport.height);
  const html = `<!doctype html><html data-theme="${input.theme?.scheme ?? 'light'}" style="${escapeMarkup(input.theme?.variables ?? '')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self' about: https: http:; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escapeMarkup(input.title)}</title><style>
:root{color-scheme:light;--app-surface-bg:#fff;--app-shell-bg:#f2f2f2;--panel-input-bg:rgba(0,0,0,.03);--app-control-hover-bg:#ededed;--app-ink:#1f1f1f;--app-label-muted:#737373;--panel-border:rgba(0,0,0,.06);--foreground:#111318;--app-surface-shadow:0 0 2px rgba(0,0,0,.05),0 0 16px rgba(0,0,0,.045);--font-sans:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Inter,ui-sans-serif,system-ui,sans-serif;--text-control:12px;--text-caption:11px;--spacing-control:28px}
:root[data-theme=dark]{color-scheme:dark;--app-surface-bg:#151515;--app-shell-bg:#101010;--panel-input-bg:#2b2b2d;--app-control-hover-bg:#343436;--app-ink:#e8e8e8;--app-label-muted:#a8a8a8;--panel-border:rgba(255,255,255,.14);--foreground:#e8e8e8;--app-surface-shadow:0 0 2px rgba(0,0,0,.3),0 0 16px rgba(0,0,0,.22)}
*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}body{display:flex;flex-direction:column;background:var(--app-surface-bg);color:var(--app-ink);font:var(--text-control)/1.4 var(--font-sans);-webkit-font-smoothing:antialiased}
[role=toolbar]{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;margin:0 6px 6px;padding:4px 6px;border-radius:12px;background:var(--app-surface-bg);box-shadow:var(--app-surface-shadow);flex:none;user-select:none}
.preview-caption{display:flex;align-items:center;gap:6px;margin-right:auto;padding-left:4px;color:var(--app-label-muted);font-size:var(--text-caption)}.preview-caption svg{width:14px;height:14px}
.control{position:relative;display:flex;align-items:center;gap:6px;height:var(--spacing-control);border-radius:6px;background:var(--panel-input-bg)}.control:hover{background:var(--app-control-hover-bg)}.control:focus-within{box-shadow:inset 0 0 0 1px var(--foreground)}.scale-field::after{content:'';position:absolute;right:10px;top:10px;width:5px;height:5px;border-right:1px solid var(--app-label-muted);border-bottom:1px solid var(--app-label-muted);transform:rotate(45deg);pointer-events:none}
select,input{height:100%;min-width:0;margin:0;border:0;outline:none;border-radius:inherit;background:transparent;color:inherit;font:inherit;font-variant-numeric:tabular-nums;appearance:none;-webkit-appearance:none}select{width:126px;padding:0 26px 0 10px;cursor:pointer}option{background:var(--app-surface-bg);color:var(--app-ink)}.dimensions{display:flex;align-items:center;gap:4px}.dimension-field{padding:0 8px}.dimension-field>span{color:var(--app-label-muted);font-size:var(--text-caption)}input{width:42px;padding:0;text-align:right;appearance:textfield}input::-webkit-inner-spin-button,input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}.dimension-field:has(input:disabled){background:transparent}.dimension-field:has(input:disabled):hover{background:transparent}input:disabled{color:var(--app-label-muted)}.dimension-field>[data-auto-height]{font-size:var(--text-caption)}[hidden]{display:none!important}.dimension-times{color:var(--app-label-muted);font-size:var(--text-caption)}output{min-width:38px;padding:0 4px;text-align:right;color:var(--app-label-muted);font-size:var(--text-caption);font-variant-numeric:tabular-nums}
@media(max-width:480px){.preview-caption{display:none}}@media(max-width:320px){[role=toolbar]{gap:4px;padding:4px}.dimensions{gap:2px}.dimension-field{padding:0 4px}select{width:110px}output{min-width:32px;padding:0}}
[data-preview-stage]{position:relative;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;background:var(--app-shell-bg)}[data-preview-size]{position:relative;margin:0 auto}iframe{position:absolute;left:0;top:0;transform-origin:0 0;border:0;background:white;display:block}
</style></head><body><div role="toolbar" aria-label="Preview presentation">
<span class="preview-caption"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2"/><path d="M2 6h12"/></svg>Preview</span>
<label class="control scale-field" title="Preview scale"><select id="preview-scale" aria-label="Preview scale"><option value="actual">100%</option><option value="fit-width">Fit width</option><option value="fit-viewport" selected>Fit viewport</option></select></label>
<div class="dimensions"><label class="control dimension-field" title="Viewport width"><span>W</span><input id="preview-width" aria-label="Preview width" type="number" min="1" max="16384" step="1" value="${width}"></label><span class="dimension-times" aria-hidden="true">×</span><label class="control dimension-field" title="Viewport height"><span>H</span><input id="preview-height" aria-label="Preview height" type="number" min="1" max="16384" step="1" value="${height}"><span data-auto-height hidden>auto</span></label></div><output aria-label="Display zoom" title="Display zoom"></output>
</div><div data-preview-stage><div data-preview-size><iframe title="${escapeMarkup(input.title)}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads" style="width:${width}px;height:${height}px" srcdoc="${escapeMarkup(input.html)}"></iframe></div></div><script>((__name) => (${browserPreviewRuntime.toString()}))((fn) => fn)();</script></body></html>`;
  if (
    new TextEncoder().encode(html).byteLength >
    (input.maxBytes ?? DEFAULT_MAX_BYTES)
  )
    throw new HtmlExportLimitError('bytes');
  return html;
}
