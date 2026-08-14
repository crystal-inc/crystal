import { describe, expect, it, vi } from 'vitest';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';

describe('createPublishedCapability', () => {
  it('reads null before a value is published', () => {
    const capability = createPublishedCapability<string>('test');

    expect(capability.read()).toBeNull();
  });

  it('reads the published value', () => {
    const capability = createPublishedCapability<string>('test');

    capability.publish('active');

    expect(capability.read()).toBe('active');
  });

  it('notifies subscribers only for visible state transitions', () => {
    const capability = createPublishedCapability<object>('test');
    const listener = vi.fn();
    const value = {};
    capability.subscribe(listener);

    capability.publish(value);
    capability.publish(value);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('clears the current value when its release runs', () => {
    const capability = createPublishedCapability<string>('test');
    const listener = vi.fn();
    capability.subscribe(listener);
    const release = capability.publish('active');

    release();

    expect(capability.read()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps release and unsubscribe idempotent', () => {
    const capability = createPublishedCapability<string>('test');
    const listener = vi.fn();
    const unsubscribe = capability.subscribe(listener);
    const release = capability.publish('active');

    unsubscribe();
    unsubscribe();
    release();
    release();

    expect(capability.read()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not let an older release clear a newer publication', () => {
    const capability = createPublishedCapability<string>('test');
    const releaseOlder = capability.publish('older');
    capability.publish('newer');

    releaseOlder();

    expect(capability.read()).toBe('newer');
  });
});
