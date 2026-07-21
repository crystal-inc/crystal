import type { ComponentType, LazyExoticComponent } from 'react';

export type ProductScreen<Props> =
  | ComponentType<Props>
  | LazyExoticComponent<ComponentType<Props>>;

export interface EditorScreenProps {
  workspaceId: string;
}

export interface ProductScreens {
  editor?: ProductScreen<EditorScreenProps>;
  workspacePicker?: ProductScreen<Record<string, never>>;
}

/**
 * Endpoint-owned product substitutions.
 *
 * Shared behavior stays in the product package. An app only fills a slot when
 * that screen needs an endpoint-specific implementation or dependencies.
 */
export interface ProductComposition {
  screens: ProductScreens;
}
