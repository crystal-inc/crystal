import type { VariableType } from '../types';
export type ParsedLiteral = { type: string; raw: unknown };
export function parseLiteral(_source: string, _type: VariableType): ParsedLiteral | null {
  return null;
}
