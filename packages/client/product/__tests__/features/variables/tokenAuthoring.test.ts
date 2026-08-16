/**
 * Example-based unit tests for the registry authoring-schema reads.
 *
 * The PROPERTIES live beside these in `invariants/` — testing conventions keep
 * one test category per file, and these three are exhaustive or example-based
 * rather than generated.
 */
import { describe, expect, it } from 'vitest';
import { TOKEN_DOMAIN } from '@repo/engine/tokens';
import {
  compositeFieldLabel,
  compositeFieldsOf,
  tokenTypeSummary,
} from '@/features/variables/shared/domain/tokenAuthoring';
import type { TokenType } from '@repo/engine/tokens';

describe('tokenTypeSummary', () => {
  it('refuses a type the registry never declared', () => {
    expect(() => tokenTypeSummary('notAType' as TokenType)).toThrow(
      /Unregistered Token type/,
    );
  });
});

describe('the registry’s composite types', () => {
  /**
   * Guards the generated properties next door against passing vacuously: they
   * draw from the registry's composite fields, so an empty registry would make
   * every one of them trivially true.
   */
  it('declare composite fields for the properties to draw from', () => {
    const composite = TOKEN_DOMAIN.types.filter(
      (summary) => summary.value.kind === 'composite',
    );

    expect(composite.length).toBeGreaterThan(0);
    expect(compositeFieldsOf('typography').length).toBeGreaterThan(0);
  });

  it('label every field of one type distinguishably', () => {
    for (const summary of TOKEN_DOMAIN.types) {
      if (summary.value.kind !== 'composite') continue;
      const labels = summary.value.fields.map((field) =>
        compositeFieldLabel(field.key),
      );
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
});
