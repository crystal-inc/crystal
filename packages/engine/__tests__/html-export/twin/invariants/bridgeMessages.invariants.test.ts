import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import { parseTwinToHostMessage } from '../../../../src/html-export/twin/bridgeMessages';
import { anyData, twinToHostMessage } from './_arbitraries';

describe('parseTwinToHostMessage invariants', () => {
  it.prop([anyData])('never throws', (data) => {
    parseTwinToHostMessage(data);
  });

  it.prop([twinToHostMessage])('round-trips every valid message', (m) => {
    expect(parseTwinToHostMessage(structuredClone(m))).toEqual(m);
  });

  it.prop([anyData])(
    'anything it accepts is accepted again unchanged',
    (data) => {
      const parsed = parseTwinToHostMessage(data);
      if (parsed !== null)
        expect(parseTwinToHostMessage(parsed)).toEqual(parsed);
    },
  );
});
