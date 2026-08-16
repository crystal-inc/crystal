import { describe, expect, it } from 'vitest';
import {
  ThemeStore,
} from '@repo/engine/variables';
import {
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
} from '@repo/engine/tokens';
import { createStandaloneVariableStore } from '@repo/engine/testing';
import { VariableStore } from '@repo/engine/variables';
import * as Y from 'yjs';

describe('ThemeStore', () => {
  it('creates identity-owned Themes and resolves an order-independent capability union', () => {
    const variables = createStandaloneVariableStore();
    variables.addSet({ id: 'core', name: 'Core', variables: {} });
    variables.addSet({ id: 'accent', name: 'Accent', variables: {} });
    variables.addSet({ id: 'manual', name: 'Manual', variables: {} });
    variables.setTokenSetStatus('core', 'reference-only');
    variables.setTokenSetStatus('accent', 'enabled');
    variables.setTokenSetStatus('manual', 'reference-only');

    const themes = new ThemeStore(variables);
    expect(themes.createGroup({ id: 'scheme', name: 'Scheme' })).toEqual({
      ok: true,
      groupId: 'scheme',
    });
    expect(themes.createGroup({ id: 'contrast', name: 'Contrast' })).toEqual({
      ok: true,
      groupId: 'contrast',
    });
    expect(
      themes.createTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'core', status: 'reference-only' },
          { setId: 'accent', status: 'disabled' },
        ],
      }),
    ).toEqual({ ok: true, themeId: 'dark' });
    expect(
      themes.createTheme({
        id: 'high',
        name: 'High',
        groupId: 'contrast',
        sets: [
          { setId: 'accent', status: 'enabled' },
          { setId: 'core', status: 'disabled' },
        ],
      }),
    ).toEqual({ ok: true, themeId: 'high' });

    expect(themes.selectTheme('contrast', 'high')).toEqual({ ok: true });
    expect(themes.selectTheme('scheme', 'dark')).toEqual({ ok: true });

    expect(themes.getActiveThemes()).toEqual(
      new Map([
        ['scheme', 'dark'],
        ['contrast', 'high'],
      ]),
    );
    expect(themes.getEffectiveSetStatuses()).toEqual(
      new Map([
        ['core', 'reference-only'],
        ['accent', 'enabled'],
        ['manual', 'disabled'],
      ]),
    );

    variables.setTokenSetStatus('core', 'enabled');

    expect(themes.getActiveThemes()).toEqual(new Map());
    expect(themes.getEffectiveSetStatuses()).toEqual(
      new Map([
        ['core', 'enabled'],
        ['accent', 'enabled'],
        ['manual', 'disabled'],
      ]),
    );
  });

  it('replaces only the active Theme in the selected Theme Group', () => {
    const variables = createStandaloneVariableStore();
    variables.addSet({ id: 'set', name: 'Set', variables: {} });
    const themes = new ThemeStore(variables);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createGroup({ id: 'density', name: 'Density' });
    themes.createTheme({
      id: 'light',
      name: 'Light',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    themes.createTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'reference-only' }],
    });

    expect(themes.selectTheme('scheme', 'light')).toEqual({ ok: true });
    expect(themes.selectTheme('density', 'dark')).toEqual({
      ok: false,
      reason: 'ThemeGroupMismatch',
      ids: ['density', 'dark'],
    });
    expect(themes.selectTheme('scheme', 'dark')).toEqual({ ok: true });

    expect(themes.getActiveThemes()).toEqual(new Map([['scheme', 'dark']]));
    expect(themes.getEffectiveSetStatuses().get('set')).toBe('reference-only');
  });

  it('keeps slash-derived Set folders independent from identity-owned Theme Groups', () => {
    const variables = createStandaloneVariableStore();
    expect(
      variables.addSet({ id: 'set', name: 'Brand/Dark', variables: {} }),
    ).toEqual({ ok: true, setId: 'set' });
    const themes = new ThemeStore(variables);
    expect(themes.createGroup({ id: 'brand', name: 'Brand' })).toEqual({
      ok: true,
      groupId: 'brand',
    });
    expect(
      themes.createTheme({
        id: 'theme',
        name: 'Dark',
        groupId: 'brand',
        sets: [{ setId: 'set', status: 'enabled' }],
      }),
    ).toEqual({ ok: true, themeId: 'theme' });

    expect(themes.getGroup('brand')?.id).toBe('brand');
    expect(variables.getSet('set')?.name).toBe('Brand/Dark');
  });

  it('round-trips Theme identity, selection, configuration, and manual fallback', () => {
    const source = createStandaloneVariableStore();
    source.addSet({ id: 'set', name: 'Brand/Dark', variables: {} });
    source.setTokenSetStatus('set', 'reference-only');
    const themes = new ThemeStore(source);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createTheme({
      id: 'dark',
      name: 'Dark',
      groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    themes.selectTheme('scheme', 'dark');

    const serialized = JSON.parse(JSON.stringify(serializeTokenStore(source)));
    const restoredVariables = createStandaloneVariableStore();
    const prepared = prepareTokenStoreImport(restoredVariables, serialized, 'replace');
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error(prepared.diagnostics[0]?.message);
    expect(applyPreparedTokenStoreImport(restoredVariables, prepared.value)).toEqual({ ok: true });
    const restored = new ThemeStore(restoredVariables);

    expect(restored.getGroups()).toEqual(themes.getGroups());
    expect(restored.getThemes()).toEqual(themes.getThemes());
    expect(restored.getActiveThemes()).toEqual(new Map([['scheme', 'dark']]));
    expect(restored.getEffectiveSetStatuses().get('set')).toBe('enabled');
    expect(restored.unselectTheme('scheme')).toEqual({ ok: true });
    expect(restored.getEffectiveSetStatuses().get('set')).toBe('reference-only');
  });

  it('fails closed when legacy storage assigns one Theme to multiple Groups', () => {
    const variables = createStandaloneVariableStore();
    variables.addSet({ id: 'set', name: 'Set', variables: {} });
    const themes = new ThemeStore(variables);
    themes.createGroup({ id: 'scheme', name: 'Scheme' });
    themes.createGroup({ id: 'density', name: 'Density' });
    themes.createTheme({
      id: 'dark', name: 'Dark', groupId: 'scheme',
      sets: [{ setId: 'set', status: 'enabled' }],
    });
    variables.updateVariableCollection('density', { modeIds: ['dark'] });

    expect(themes.selectTheme('scheme', 'dark')).toEqual({
      ok: false,
      reason: 'DuplicateThemeMembership',
      ids: ['dark', 'scheme', 'density'],
    });
    expect(themes.getActiveThemes()).toEqual(new Map());
  });

  it('fails closed when persisted active Theme membership names the wrong Group', () => {
    const ydoc = new Y.Doc();
    const activeModes = ydoc.getMap<string>('activeThemes');
    const variables = new VariableStore(
      ydoc,
      ydoc.getMap('tokenSets'),
      ydoc.getMap('themes'),
      ydoc.getMap('themeGroups'),
      activeModes,
      ydoc.getMap('tokenSetStatuses'),
      { kind: 'test' },
    );
    variables.addSet({ id: 'set', name: 'Set', variables: {} });
    variables.addVariableCollection({ id: 'scheme', name: 'Scheme', modeIds: [] });
    variables.addVariableCollection({ id: 'density', name: 'Density', modeIds: [] });
    variables.addVariableMode({
      id: 'dark', name: 'Dark', group: 'scheme',
      selectedSets: [{ setId: 'set', status: 'enabled' }],
    });
    variables.updateVariableCollection('scheme', { modeIds: ['dark'] });

    activeModes.set('density', 'dark');

    expect(variables.getTokenSetStatus('set')).toBe('disabled');
    expect(variables.getResolutionSnapshot().enabledPaths.size).toBe(0);
  });

  it('does not cache transient Theme projections that reuse candidate identities', () => {
    const variables = createStandaloneVariableStore();
    variables.addSet({ id: 'set', name: 'Set', variables: {} });
    const collection = new Map([
      ['group', { id: 'group', name: 'Group', modeIds: ['theme'] }],
    ]);
    const projection = (status: 'enabled' | 'disabled') => ({
      collections: collection,
      modes: new Map([['theme', {
        id: 'theme', name: 'Theme', group: 'group',
        selectedSets: [{ setId: 'set', status }],
      }]]),
      activeModes: new Map([['group', 'theme']]),
      additionalSetIds: [],
    });

    expect(variables.getResolutionSnapshot({ themeProjection: projection('disabled') })
      .setStatuses.get('set')).toBe('disabled');
    expect(variables.getResolutionSnapshot({ themeProjection: projection('enabled') })
      .setStatuses.get('set')).toBe('enabled');
  });
});
