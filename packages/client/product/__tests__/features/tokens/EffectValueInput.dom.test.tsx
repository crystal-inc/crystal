import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import { ValueInputSwitch } from '@/features/tokens/shared/components/ValueInputSwitch';
import type { TokenValue } from '@repo/engine/tokens';
import { renderWithDoc } from '../../_test-utils';
import { setTestToken } from '../../_tokenTestUtils';

afterEach(cleanup);

function Harness({ opacity }: { opacity?: string } = {}) {
  const [value, setValue] = useState<TokenValue>({
    type: 'effect',
    parts: {
      type: 'dropShadow',
      color: '#00000040',
      x: '0',
      y: '4',
      radius: '8',
      spread: '0',
      ...(opacity === undefined ? {} : { opacity }),
    },
  });
  return (
    <>
      <ValueInputSwitch type='effect' value={value} onChange={setValue} />
      <output aria-label='Authored effect'>{JSON.stringify(value)}</output>
    </>
  );
}

describe('Effect token editor', () => {
  it.each([undefined, '0.5'])(
    'restores the original opacity source %s when a live draft is cancelled',
    async (opacity) => {
      const { user } = await renderWithDoc(<Harness opacity={opacity} />);
      const input = screen.getByRole('textbox', { name: 'Opacity' });
      const original = screen.getByRole('status', {
        name: 'Authored effect',
      }).textContent;
      await user.clear(input);
      await user.type(input, 'invalid opacity');
      expect(
        screen.getByRole('status', { name: 'Authored effect' }).textContent,
      ).toContain('"opacity":"invalid opacity"');
      await user.keyboard('{Escape}');
      expect(
        screen.getByRole('status', { name: 'Authored effect' }).textContent,
      ).toBe(original);
      expect(input).toHaveProperty(
        'value',
        opacity === undefined ? '25%' : '50%',
      );
    },
  );

  it('inherits shadow alpha and overrides it with an opacity token without replacing color', async () => {
    const { user } = await renderWithDoc(<Harness />, {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'alpha', name: 'Alpha', tokens: {} });
        setTestToken(doc.tokenStore, 'alpha', 'alpha.soft', {
          name: 'alpha.soft',
          type: 'opacity',
          value: { type: 'opacity', source: '0.2' },
        });
      },
    });
    expect(screen.getByRole('textbox', { name: 'Opacity' })).toHaveProperty(
      'value',
      '25%',
    );
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Opacity' }),
    );
    await user.click(await screen.findByRole('button', { name: 'alpha.soft' }));
    expect(
      screen.getByRole('status', { name: 'Authored effect' }).textContent,
    ).toContain('"opacity":"{alpha.soft}"');
    expect(
      screen.getByRole('status', { name: 'Authored effect' }).textContent,
    ).toContain('"color":"#00000040"');
    await user.type(screen.getByRole('textbox', { name: 'Opacity' }), ' + ');
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Opacity' }),
    );
    await user.click(await screen.findByRole('button', { name: 'alpha.soft' }));
    expect(
      screen.getByRole('status', { name: 'Authored effect' }).textContent,
    ).toContain('"opacity":"{alpha.soft} + {alpha.soft}"');
    await user.clear(screen.getByRole('textbox', { name: 'Opacity' }));
    await user.keyboard('{Enter}');
    expect(
      screen.getByRole('status', { name: 'Authored effect' }).textContent,
    ).not.toContain('"opacity":');
  });

  it('offers Number, Dimension and Spacing for Blur, excluding unrelated types', async () => {
    const { user } = await renderWithDoc(<Harness />, {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'radii', name: 'Radii', tokens: {} });
        for (const type of [
          'number',
          'dimension',
          'spacing',
          'opacity',
          'strokeWidth',
        ] as const) {
          setTestToken(doc.tokenStore, 'radii', `radius.${type}`, {
            name: `radius.${type}`,
            type,
            value: { type, source: '12' },
          });
        }
      },
    });
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Blur' }),
    );
    await user.type(
      screen.getByRole('searchbox', { name: 'Search tokens' }),
      'radius.',
    );
    for (const type of ['number', 'dimension', 'spacing'])
      expect(
        await screen.findByRole('button', {
          name: new RegExp(`radius\\.${type}`),
        }),
      ).toBeTruthy();
    for (const type of ['opacity', 'strokeWidth'])
      expect(
        screen.queryByRole('button', { name: new RegExp(`radius\\.${type}`) }),
      ).toBeNull();
    await user.click(screen.getByRole('button', { name: /radius.number/ }));
    expect(
      screen.getByRole('status', { name: 'Authored effect' }).textContent,
    ).toContain('"radius":"{radius.number}"');
    const blur = () => screen.getByRole('textbox', { name: 'Blur' });
    expect(blur()).toHaveProperty('value', '{radius.number}');
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Blur' }),
    );
    await user.click(
      await screen.findByRole('button', { name: /radius.spacing/ }),
    );
    expect(blur()).toHaveProperty('value', '{radius.spacing}');
    await user.type(blur(), ' + ');
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Blur' }),
    );
    await user.click(
      await screen.findByRole('button', { name: /radius.dimension/ }),
    );
    expect(blur()).toHaveProperty(
      'value',
      '{radius.spacing} + {radius.dimension}',
    );
    expect(
      screen.getByRole('status', { name: 'Authored effect' }).textContent,
    ).toContain('"radius":"{radius.spacing} + {radius.dimension}"');
  });

  it('shows one effect with its fields always visible', async () => {
    await renderWithDoc(<Harness />);
    expect(screen.getByRole('combobox', { name: 'Effect type' })).toBeTruthy();
    for (const name of ['X', 'Y', 'Blur', 'Spread']) {
      expect(screen.getByRole('textbox', { name })).toBeTruthy();
    }
    expect(screen.getByRole('textbox', { name: 'Color value' })).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: /settings|Add entry|Remove entry/i,
      }),
    ).toBeNull();
    expect(screen.queryByText('Blend mode')).toBeNull();
  });

  it('inserts reference-only tokens through the picker and autocomplete without admitting disabled sets', async () => {
    const { user } = await renderWithDoc(<Harness />, {
      setup: (doc) => {
        for (const status of ['reference-only', 'disabled'] as const) {
          doc.tokenStore.addSet({ id: status, name: status, tokens: {} });
          setTestToken(doc.tokenStore, status, `radius.${status}`, {
            name: `radius.${status}`,
            type: 'number',
            value: { type: 'number', source: '16' },
          });
          doc.tokenStore.setTokenSetStatus(status, status);
        }
      },
    });
    const blur = () => screen.getByRole('textbox', { name: 'Blur' });
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Blur' }),
    );
    expect(
      screen.queryByRole('button', { name: /radius.disabled/ }),
    ).toBeNull();
    await user.click(
      await screen.findByRole('button', { name: 'radius.reference-only' }),
    );
    expect(blur()).toHaveProperty('value', '{radius.reference-only}');
    await user.type(blur(), ' + $radius.ref');
    await user.click(
      await screen.findByRole('button', { name: /radius.reference-only/ }),
    );
    expect(blur()).toHaveProperty(
      'value',
      '{radius.reference-only} + $radius.reference-only',
    );
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Blur' }),
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull();
    expect(blur()).toHaveProperty(
      'value',
      '{radius.reference-only} + $radius.reference-only',
    );
  });

  it.each(['Blur', 'Background blur'])(
    'authors %s with only its radius',
    async (label) => {
      const { user } = await renderWithDoc(<Harness />);
      await user.click(screen.getByRole('combobox', { name: 'Effect type' }));
      await user.click(screen.getByRole('option', { name: label }));
      expect(screen.getByRole('textbox', { name: 'Blur' })).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: 'Color value' })).toBeNull();
      expect(screen.queryByRole('textbox', { name: 'X' })).toBeNull();
      const value = JSON.parse(
        screen.getByRole('status', { name: 'Authored effect' }).textContent!,
      );
      expect(Object.keys(value.parts).sort()).toEqual(['radius', 'type']);
    },
  );

  it('restores required shadow fields when changing from blur to inner shadow', async () => {
    const { user } = await renderWithDoc(<Harness />);
    await user.click(screen.getByRole('combobox', { name: 'Effect type' }));
    await user.click(screen.getByRole('option', { name: 'Blur' }));
    await user.click(screen.getByRole('combobox', { name: 'Effect type' }));
    await user.click(screen.getByRole('option', { name: 'Inner shadow' }));
    for (const name of ['X', 'Y', 'Blur', 'Spread']) {
      expect(screen.getByRole('textbox', { name })).toBeTruthy();
    }
  });

  it('offers color tokens as the shadow color reference', async () => {
    const { user } = await renderWithDoc(<Harness />, {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'colors', name: 'Colors', tokens: {} });
        setTestToken(doc.tokenStore, 'colors', 'brand.primary', {
          name: 'brand.primary',
          type: 'color',
          value: { type: 'color', source: '#ff0000ff' },
        });
      },
    });
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Color' }),
    );
    await user.type(
      screen.getByRole('searchbox', { name: 'Search tokens' }),
      'brand',
    );
    await user.click(
      await screen.findByRole('button', { name: /brand.primary/ }),
    );
    expect(
      within(screen.getByRole('status', { name: 'Authored effect' })).getByText(
        /\{brand.primary\}/,
      ),
    ).toBeTruthy();
  });
});
