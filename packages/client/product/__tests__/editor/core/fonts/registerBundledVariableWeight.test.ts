import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { getRegisteredAllSubsets, registerFont } from '@repo/renderer';
import { registerBundledVariableWeight } from '@/features/editor/core/fonts/registerBundledVariableWeight';

const interVariable = readFileSync(
  fileURLToPath(
    new URL('../../../../src/assets/fonts/InterVariable.ttf', import.meta.url),
  ),
);

it('draws a weight the bundled variable face covers from that face, pinned to the weight', async () => {
  const buffer = interVariable.buffer.slice(
    interVariable.byteOffset,
    interVariable.byteOffset + interVariable.byteLength,
  );
  await registerFont('Inter', buffer, {
    weight: 400,
    italic: false,
    axes: { wght: 400 },
    bundled: true,
  });

  for (const weight of [375, 420]) {
    expect(
      await registerBundledVariableWeight({
        family: 'Inter',
        weight,
        italic: false,
      }),
    ).toBe(true);
    const [face] = getRegisteredAllSubsets('Inter', weight, false);
    expect(face).toMatchObject({
      weight,
      bundled: true,
      defaultAxes: { wght: weight },
    });
  }
  // Outside the axis, another family, or a tuple already served: the usual path.
  expect(
    await registerBundledVariableWeight({
      family: 'Inter',
      weight: 950,
      italic: false,
    }),
  ).toBe(false);
  expect(
    await registerBundledVariableWeight({
      family: 'Roboto',
      weight: 375,
      italic: false,
    }),
  ).toBe(false);
  expect(
    await registerBundledVariableWeight({
      family: 'Inter',
      weight: 400,
      italic: false,
    }),
  ).toBe(false);
});
