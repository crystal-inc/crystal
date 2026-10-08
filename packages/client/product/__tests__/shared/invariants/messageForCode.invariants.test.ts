import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { messageForCode } from '@/shared/messageForCode';

it.prop([fc.string().filter((code) => code !== 'known')])(
  'unknown codes never render arbitrary or inherited text',
  (code) => {
    expect(messageForCode({ known: 'Owned copy' }, code, 'Fallback')).toBe(
      'Fallback',
    );
  },
);

it.prop([fc.jsonValue()])(
  'only a known string code resolves a message',
  (code) => {
    expect(messageForCode({ known: 'Owned copy' }, code, null)).toBe(
      code === 'known' ? 'Owned copy' : null,
    );
  },
);
