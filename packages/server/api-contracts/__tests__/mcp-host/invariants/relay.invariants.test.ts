import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { parseHostResult } from '../../../src/mcp-host/relay';

it.prop([
  fc.uuid(),
  fc.uint8Array({ minLength: 32, maxLength: 32 }),
  fc.constantFrom('png', 'jpg', 'webp'),
])(
  'preserves valid images and their resource links through the relay parser',
  (namespace, digestBytes, extension) => {
    const name = Buffer.from(digestBytes).toString('hex') + '.' + extension;
    const link = {
      type: 'resource_link',
      name,
      uri: 'crystal-image://' + namespace + '/' + name,
      mimeType:
        extension === 'png'
          ? 'image/png'
          : extension === 'jpg'
            ? 'image/jpeg'
            : 'image/webp',
    };
    const image = {
      type: 'image',
      mimeType: link.mimeType,
      data: Buffer.from(digestBytes).toString('base64'),
    };
    expect(parseHostResult({ content: [image, link] })).toEqual({
      content: [image, link],
    });
  },
);
