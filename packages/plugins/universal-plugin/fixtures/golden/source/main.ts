import type { Universal } from '../../../src/frontends/universal/universal';

export async function run(universal: Universal): Promise<void> {
  await universal.edit('Build golden fixture', (tx) => {
    const frame = tx.createFrame({
      name: 'Golden frame',
      width: 320,
      height: 180,
      cornerRadius: [16, 16, 16, 16],
    });
    tx.createText({
      name: 'Golden title',
      characters: 'Universal plugin',
      x: 24,
      y: 24,
    }).place(frame.ref);
    const variables = tx.createVariableSet('Golden variables');
    tx.createVariable(variables, 'spacing/base', { type: 'number', value: 8 });
    return frame.ref;
  });
}
