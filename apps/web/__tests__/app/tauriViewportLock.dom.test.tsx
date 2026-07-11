import { describe, it, expect, afterEach } from 'vitest';
import { applyTauriViewportLock } from '@/app/tauriViewportLock';

/**
 * The zoom lock (`maximum-scale=1, user-scalable=no`) suppresses pinch-zoom of
 * the whole webview so the canvas behaves like a native app. On the regular WEB
 * build this MUST NOT run — locking user-scalable in a browser is a WCAG 1.4.4
 * violation. The helper gates the injection on `isTauri()`.
 */
const BASE = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
const LOCKED = `${BASE}, maximum-scale=1, user-scalable=no`;

function setViewportMeta(content: string): HTMLMetaElement {
  document.head.querySelector('meta[name="viewport"]')?.remove();
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'viewport');
  meta.setAttribute('content', content);
  document.head.appendChild(meta);
  return meta;
}

/** Make `isTauri()` report true by installing the Tauri v2 internals marker. */
function enterTauri(): void {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
}

describe('applyTauriViewportLock', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    document.head.querySelector('meta[name="viewport"]')?.remove();
  });

  it('appends the zoom lock to the viewport meta inside the Tauri shell', () => {
    enterTauri();
    const meta = setViewportMeta(BASE);
    applyTauriViewportLock();
    expect(meta.getAttribute('content')).toBe(LOCKED);
  });

  it('leaves the viewport meta untouched in a plain browser', () => {
    const meta = setViewportMeta(BASE);
    applyTauriViewportLock();
    expect(meta.getAttribute('content')).toBe(BASE);
  });

  it('is idempotent — never appends the lock twice', () => {
    enterTauri();
    const meta = setViewportMeta(BASE);
    applyTauriViewportLock();
    applyTauriViewportLock();
    expect(meta.getAttribute('content')).toBe(LOCKED);
  });
});
