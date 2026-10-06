import type { TokenValue } from '@repo/engine/tokens';

export type StarterKitId = 'crystal-basics' | 'tailwind' | 'radix' | 'shadcn';

export interface StarterKitToken {
  readonly path: string;
  readonly value: TokenValue;
}

export interface StarterKitDefinition {
  readonly id: StarterKitId;
  readonly name: string;
  readonly description: string;
  readonly core: readonly StarterKitToken[];
  readonly modes?: {
    readonly light: readonly StarterKitToken[];
    readonly dark: readonly StarterKitToken[];
  };
}
