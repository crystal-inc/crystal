import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type { Input } from '../core/input/input.ts';
import { inspectorScrollContainer } from './inspector.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import { observedValue, waitUntilValue } from '../core/wait.ts';
import { createPropertyControl, type PropertyControl } from './properties.ts';

export type AppearanceCollectionKind = 'fill' | 'stroke' | 'effect';

export interface AppearanceCollectionItemControl {
  readonly position: number;
  hasControl(field: string): Promise<boolean>;
  waitForControl(field: string): Promise<PropertyControl>;
  control(field: string): Promise<PropertyControl>;
  remove(): Promise<void>;
}

export interface AppearanceCollectionControl {
  count(): Promise<number>;
  waitForCount(expected: number): Promise<void>;
  item(position: number): AppearanceCollectionItemControl;
  add(option?: string): Promise<void>;
}

const COLLECTION_LABELS = {
  fill: 'Fill',
  stroke: 'Stroke',
  effect: 'Effect',
} as const;

const MAX_COLLECTION_ITEMS = 64;

function requireVisibleName(value: string, subject: string): void {
  if (value.trim().length === 0) {
    throw new Error(`Appearance collection ${subject} cannot be empty`);
  }
}

function requirePosition(position: number): void {
  if (!Number.isInteger(position) || position < 1) {
    throw new Error(
      'Appearance collection positions are one-based positive integers',
    );
  }
}

function requireExpectedCount(expected: number): void {
  if (!Number.isInteger(expected) || expected < 0) {
    throw new Error(
      'Expected appearance collection count must be a non-negative integer',
    );
  }
}

export function createAppearanceCollectionControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  kind: AppearanceCollectionKind,
): AppearanceCollectionControl {
  const label = COLLECTION_LABELS[kind];
  const rowName = (position: number) => `${label} ${position}`;
  const fieldName = (position: number, field: string) =>
    `${rowName(position)} ${field}`;

  const count = async (): Promise<number> => {
    for (let position = 1; position <= MAX_COLLECTION_ITEMS; position += 1) {
      const matches = await findAllByAccessibleName(
        target,
        automationProfile,
        rowName(position),
        browser,
      );
      if (matches.length > 1) {
        throw new Error(
          `Expected one appearance collection row ${JSON.stringify(rowName(position))}, found ${matches.length}`,
        );
      }
      if (matches.length === 0) return position - 1;
    }
    throw new Error(
      `Appearance collection ${JSON.stringify(kind)} exceeded ${MAX_COLLECTION_ITEMS} rows`,
    );
  };

  const item = (position: number): AppearanceCollectionItemControl => {
    requirePosition(position);
    return Object.freeze({
      position,
      async hasControl(field: string): Promise<boolean> {
        requireVisibleName(field, 'field');
        const matches = await findAllByAccessibleName(
          target,
          automationProfile,
          fieldName(position, field),
          browser,
        );
        if (matches.length > 1) {
          throw new Error(
            `Expected one appearance collection control ${JSON.stringify(fieldName(position, field))}, found ${matches.length}`,
          );
        }
        return matches.length === 1;
      },
      async waitForControl(field: string): Promise<PropertyControl> {
        requireVisibleName(field, 'field');
        await waitUntilValue(
          async () => observedValue(await this.hasControl(field)),
          (visible) => visible,
          {
            description: `appearance collection control ${JSON.stringify(fieldName(position, field))}`,
          },
        );
        return this.control(field);
      },
      async control(field: string): Promise<PropertyControl> {
        requireVisibleName(field, 'field');
        return createPropertyControl(
          target,
          automationProfile,
          input,
          fieldName(position, field),
          undefined,
          field === 'details' ? 'requires-pointer-event' : undefined,
        );
      },
      async remove(): Promise<void> {
        await input.clickControl(
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            `Remove ${kind} ${position}`,
          ),
          await inspectorScrollContainer(target, automationProfile),
        );
      },
    });
  };

  return Object.freeze({
    count,
    async waitForCount(expected: number): Promise<void> {
      requireExpectedCount(expected);
      await waitUntilValue(
        async () => observedValue(await count()),
        (actual) => actual === expected,
        {
          description: `appearance collection ${JSON.stringify(kind)} count ${expected}`,
        },
      );
    },
    item,
    async add(option?: string): Promise<void> {
      if (option !== undefined) requireVisibleName(option, 'option');
      const scrollOptions = await inspectorScrollContainer(
        target,
        automationProfile,
      );
      await input.clickControl(
        await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          `Add ${kind}`,
        ),
        automationProfile.id === 'macos-mac2'
          ? { ...scrollOptions, mustBeAimed: 'opens-menu' }
          : scrollOptions,
      );
      if (option !== undefined) {
        // Portalled to the document body, so the Inspector is not its scroll
        // container — see the same call in `properties.chooseOption`.
        await input.clickControl(
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            option,
          ),
          { mustBeAimed: 'menu-item' },
        );
      }
    },
  });
}
