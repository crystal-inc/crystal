import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebHost } from '../../src/host/createWebHost';

describe('createWebHost', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('provides browser capabilities without exposing target identity', () => {
    const host = createWebHost();

    expect(host).not.toHaveProperty('runtime');
    expect(host).not.toHaveProperty('os');
    expect(host.renderer).toEqual({ kind: 'wasm' });
    expect(host.configureViewport(document)).toBeTypeOf('function');
  });

  it('binds navigation to browser history and popstate', () => {
    const host = createWebHost();
    const listener = vi.fn();
    const unsubscribe = host.navigation.subscribe(listener);

    host.navigation.push('/editor/demo');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(host.navigation.currentPath()).toBe('/editor/demo');
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(listener).toHaveBeenCalledOnce();
  });

  it('persists with a transient browser download and reports failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const host = createWebHost();

    await expect(host.files.save('hello', 'hello.txt', 'text/plain')).resolves.toBe('saved');
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');

    createObjectURL.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    await expect(host.files.save('hello', 'hello.txt', 'text/plain')).resolves.toBe('failed');
  });
});
