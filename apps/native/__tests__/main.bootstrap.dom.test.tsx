import { beforeEach, expect, it, vi } from 'vitest';
// Compile host dependencies during collection. Each case still evaluates a fresh
// main module after resetModules; its deadline measures bootstrap sequencing.
import '../src/host/createNativeHost';

const ports = vi.hoisted(() => {
  let finishCold!: (urls: string[]) => void;
  let listener: (urls: string[]) => void = () => {};
  const render = vi.fn();
  return {
    render,
    getCurrent: vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          finishCold = resolve;
        }),
    ),
    onOpenUrl: vi.fn(async (next: (urls: string[]) => void) => {
      listener = next;
      return vi.fn();
    }),
    complete: (urls: string[]) => finishCold(urls),
    emit: (urls: string[]) => listener(urls),
  };
});
vi.mock('react-dom/client', () => ({
  createRoot: () => ({ render: ports.render, unmount: vi.fn() }),
}));
vi.mock('@repo/product/styles.css', () => ({}));
vi.mock('@repo/product/ProductApp', () => ({ ProductApp: () => null }));
vi.mock('@repo/ui-kit/feedback/Toaster', () => ({ Toaster: () => null }));
vi.mock('../src/productComposition', () => ({ nativeProductComposition: {} }));
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: vi.fn() }));
vi.mock('../src/host/invokeCommand', () => ({
  invoke: vi.fn(async () => 'ios'),
  rejectedCommand: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-deep-link', () => ({
  getCurrent: ports.getCurrent,
  onOpenUrl: ports.onOpenUrl,
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  document.body.innerHTML = '<div id="root"></div>';
  window.history.replaceState(null, '', '/');
});
it('actual native entrypoint resolves cold invitation before rendering product/auth', async () => {
  await import('../src/main');
  await vi.waitFor(() => expect(ports.getCurrent).toHaveBeenCalledOnce());
  expect(ports.onOpenUrl).toHaveBeenCalledOnce();
  expect(ports.render).not.toHaveBeenCalled();
  ports.complete(['crystal-auth://invitations#token=cold-proof']);
  await vi.waitFor(() => expect(ports.render).toHaveBeenCalledOnce());
  expect(window.location.pathname).toBe('/invitations');
  expect(window.location.search).toBe('');
  expect(window.location.hash).toBe('#token=cold-proof');
}, 20000);
it('actual native entrypoint keeps newer warm intent during delayed cold bootstrap', async () => {
  await import('../src/main');
  await vi.waitFor(() => expect(ports.getCurrent).toHaveBeenCalledOnce());
  ports.emit(['crystal-auth://invitations#token=newer']);
  ports.complete(['crystal-auth://invitations#token=stale']);
  await vi.waitFor(() => expect(ports.render).toHaveBeenCalledOnce());
  expect(window.location.hash).toBe('#token=newer');
}, 20000);
