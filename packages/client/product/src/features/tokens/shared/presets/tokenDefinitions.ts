import type { StarterKitToken } from './types';

export function colorTokens(
  values: Readonly<Record<string, string>>,
): StarterKitToken[] {
  return Object.entries(values).map(([path, source]) => ({
    path: `color.${path}`,
    value: { type: 'color', source },
  }));
}

export function numberTokens(
  prefix: string,
  type: 'spacing' | 'borderRadius' | 'fontSize' | 'fontWeight',
  values: Readonly<Record<string, string>>,
): StarterKitToken[] {
  return Object.entries(values).map(([name, source]) => ({
    path: `${prefix}.${name}`,
    value: { type, source },
  }));
}
