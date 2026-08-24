/**
 * The bridge host must listen on the channels the Rust plugin actually emits.
 *
 * The sibling `localBridgeCommandNames` test pins the other direction, and this
 * one is the weaker half of the pair rather than the mirror of it. A mistyped
 * COMMAND is loud: Tauri answers `Command … not found`, and a missing capability
 * grant denies the call outright. A mistyped EVENT is silent by construction —
 * `listen` accepts any string, an event nobody emits simply never arrives, and
 * there is no grant for events that could refuse it. The subscription looks
 * correct, the plugin announces faithfully, and the two never meet.
 *
 * Nothing else can see it. Every product test drives a FAKE local bridge, so it
 * exercises the contract's method and never the Tauri channel underneath;
 * `apps/web` omits the capability entirely. This file reads the two sources and
 * compares the strings, because that is the only place the two halves are
 * written down.
 *
 * The channel that motivated it is `pairing-burned`, and the reason is what that
 * event carries: the gate cancelled the user's pairing code because something
 * was guessing at it. That announcement is the ONLY thing standing between a
 * burned code and a person who watches codes stop working for no reason they can
 * see — so a typo here restores exactly the silence the cap was built to break,
 * with every suite in the repository still green.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const host = read('../../src/host/localBridge.ts');
const rustPlugin = read('../../src-tauri/plugins/tauri-plugin-crystal-local-bridge/src/lib.rs');

/** Every channel the host subscribes to, as the literal string it passes. */
function subscribedEvents(): readonly string[] {
  return [...host.matchAll(/subscribe<[^>]+>\(\s*'([^']+)'/g)].map((match) => match[1]!);
}

/** Every channel the plugin emits, read out of the Rust rather than restated. */
function emittedEvents(): readonly string[] {
  return [...rustPlugin.matchAll(/\.emit\(\s*"([^"]+)"/g)].map((match) => match[1]!);
}

describe('local bridge event routing', () => {
  it('reads a non-empty set of channels from both sides', () => {
    // Both readers are regexes over source, so a refactor that changed the shape
    // of either call would quietly match nothing and make every assertion below
    // vacuously true. Fail here instead, where the message says what happened.
    expect(subscribedEvents().length).toBeGreaterThan(0);
    expect(emittedEvents().length).toBeGreaterThan(0);
  });

  it('subscribes only to channels the plugin actually emits', () => {
    const emitted = emittedEvents();
    for (const subscribed of subscribedEvents()) {
      expect(
        emitted,
        `the host listens on "${subscribed}", which the plugin never emits — so it can only ever be silent`,
      ).toContain(subscribed);
    }
  });

  it('listens for a burned pairing window', () => {
    // Named on its own, because the assertion above passes just as happily when
    // the subscription is DELETED as when it is correct — an empty intersection
    // satisfies "every subscribed channel is emitted". This is the channel whose
    // absence is a security-relevant silence rather than a missing feature, so it
    // is pinned by name.
    expect(subscribedEvents()).toContain('local-bridge://pairing-burned');
    expect(emittedEvents()).toContain('local-bridge://pairing-burned');
  });
});
