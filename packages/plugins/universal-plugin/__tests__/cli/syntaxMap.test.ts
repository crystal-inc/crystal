import { describe, it, expect } from 'vitest';
import {
  CALL_SYNTAX_TO_METHODS,
  CONFIG_SYNTAX_TO_METHODS,
  QUALIFIED_CALL_SYNTAX_TO_METHODS,
  READ_SYNTAX_TO_METHODS,
  SELECTED_CALL_SYNTAX_TO_ROUTES,
  SYNTAX_TO_METHOD,
  WRITE_SYNTAX_TO_METHODS,
} from '../../src/cli/syntaxMap';
import { CAPABILITIES } from '../../src/capabilities/descriptor';

describe('SYNTAX_TO_METHOD (SSOT)', () => {
  it('every SYNTAX_TO_METHOD value is a real capability method (SSOT)', () => {
    const known = new Set(CAPABILITIES.map((c) => c.method));
    for (const v of Object.values(SYNTAX_TO_METHOD))
      expect(known.has(v)).toBe(true);
  });

  it('derives every channel entry from its owning descriptor syntax', () => {
    const channels = {
      calls: CALL_SYNTAX_TO_METHODS,
      qualifiedCalls: QUALIFIED_CALL_SYNTAX_TO_METHODS,
      writes: WRITE_SYNTAX_TO_METHODS,
      reads: READ_SYNTAX_TO_METHODS,
      config: CONFIG_SYNTAX_TO_METHODS,
    } as const;

    for (const descriptor of CAPABILITIES) {
      for (const channel of Object.keys(channels) as Array<
        keyof typeof channels
      >) {
        for (const spelling of descriptor.syntax?.[channel] ?? []) {
          expect(
            channels[channel][spelling],
            `${descriptor.method}.${channel}.${spelling}`,
          ).toContain(descriptor.method);
        }
      }
      for (const selector of descriptor.syntax?.callSelectors ?? []) {
        expect(
          SELECTED_CALL_SYNTAX_TO_ROUTES[selector.call],
          `${descriptor.method}.callSelectors.${selector.call}`,
        ).toContainEqual({ ...selector, method: descriptor.method });
      }
    }
  });
});
