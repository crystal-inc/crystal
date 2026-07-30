import {
  createNode,
  type BaseNode,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { resolveLineHeight } from '../../shapes/text/measure';

interface AutoBothTextSeedInput {
  readonly x: number;
  readonly y: number;
  readonly creationProperties: TextCreationProperties;
  readonly textContent?: string;
  readonly createNodeFromDefinition?: typeof createNode;
}

/**
 * Build the explicit seed shared by click-created and externally pasted Text.
 *
 * Auto-both owns its final intrinsic width and height, so the seed deliberately
 * starts at zero width and one resolved line of height. The geometry projection
 * replaces it with the measured content box; no unrelated 100 × 100 fallback
 * enters the node lifecycle.
 */
export function createAutoBothTextSeed({
  x,
  y,
  creationProperties,
  textContent,
  createNodeFromDefinition = createNode,
}: AutoBothTextSeedInput): BaseNode {
  const node = createNodeFromDefinition(
    'text',
    {
      transform: {
        x,
        y,
        width: 0,
        height: Math.ceil(
          resolveLineHeight(
            creationProperties.lineHeight,
            creationProperties.fontSize,
          ),
        ),
        rotation: 0,
      },
    },
    {
      creationProperties,
      content: {
        textContent,
      },
    },
  );
  const text = node.components.text;
  if (!text) {
    throw new Error('Text factory must create a text component');
  }

  return {
    ...node,
    components: {
      ...node.components,
      text: {
        ...text,
        autoResize: 'auto-both',
      },
    },
  };
}
