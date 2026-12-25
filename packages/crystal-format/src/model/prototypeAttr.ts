import {
  repairPrototypeComponent,
  type PrototypeRepair,
} from '@repo/engine/nodes';
import { ownPrototype, withOwnPrototype } from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import type { AttrDiagnostic, AttrSpec } from './attrs';
import type { CrystalAttrValue } from './types';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** `interaction <index>`, plus the interaction's own id when it carries one. */
const interactionDetail = (index: number, id: string | undefined): string =>
  id === undefined
    ? `interaction ${index}`
    : `interaction ${index} ${JSON.stringify(id)}`;

const repairDetail = (repair: PrototypeRepair): string | undefined => {
  if (repair.field === 'interactions' && repair.index !== undefined) {
    return interactionDetail(repair.index, repair.id);
  }
  return repair.field === 'flowStart' ? 'flowStart' : undefined;
};

const isEmptyComponent = (value: CrystalAttrValue): boolean =>
  isPlainObject(value) &&
  Object.keys(value).length === 1 &&
  Array.isArray(value.interactions) &&
  value.interactions.length === 0;

/**
 * Gives every interaction object a usable, unique id before the engine sees
 * the value: a missing id is generated and a repeated one regenerated, each
 * reported. Everything else is left for the engine's repair to judge.
 */
function assignIds(
  value: Record<string, unknown>,
  problem: (message: string, detail?: string) => void,
): Record<string, unknown> {
  if (!Array.isArray(value.interactions)) return value;
  const ids = new Set<string>();
  const interactions = value.interactions.map((raw: unknown, index) => {
    if (!isPlainObject(raw)) return raw;
    const own =
      typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : undefined;
    if (own !== undefined && !ids.has(own)) {
      ids.add(own);
      return raw;
    }
    let id = generateId();
    while (ids.has(id)) id = generateId();
    ids.add(id);
    const detail = interactionDetail(index, own);
    problem(
      own === undefined
        ? `prototype: ${detail} had no id; generated "${id}"`
        : `prototype: ${detail} repeats an id; regenerated "${id}"`,
      detail,
    );
    return { ...raw, id };
  });
  return { ...value, interactions };
}

/**
 * `prototype={…}` — the node's prototype component (`interactions` and an
 * optional `flowStart`) as one JSON object, printed after `behavior` and only
 * when the component exists; `prototype={{"interactions":[]}}` is no attribute
 * at all. Strict: the whole value is rejected when the engine's
 * `repairPrototypeComponent` would drop or change anything (an invalid or
 * repeated interaction, a clamped duration or delay, a stray direction, an
 * untrimmed flow name, an unknown key). Lenient: a missing interaction id is
 * generated and a repeated one regenerated, then the engine's repair runs and
 * every change is reported — a dropped interaction as `loss: 'part'`; a value
 * that is not an object, or keeps nothing, drops the whole attribute.
 * A collapsed window line prints only `interactions="<n>"`. On an Instance the
 * value is the instance's own prototype, which it keeps among its overrides
 * (the engine's `ownPrototype`); `overrides` leaves those entries out.
 */
export const prototypeSpec: AttrSpec<'prototype'> = {
  attr: 'prototype',
  component: 'prototype',
  printInert: true,
  absentWhen: isEmptyComponent,
  collapsedSummary: {
    attr: 'interactions',
    summarize: (value) => {
      const interactions = isPlainObject(value)
        ? value.interactions
        : undefined;
      return String(Array.isArray(interactions) ? interactions.length : 0);
    },
  },
  repair(value) {
    const problems: AttrDiagnostic[] = [];
    const problem = (
      message: string,
      detail?: string,
      loss?: Pick<AttrDiagnostic, 'loss' | 'partId'>,
    ): void => {
      problems.push({
        code: 'invalid-attr',
        attr: 'prototype',
        message,
        ...(detail === undefined ? {} : { detail }),
        ...loss,
      });
    };
    if (!isPlainObject(value)) {
      problem('prototype: expected an object with interactions', undefined, {
        loss: 'value',
      });
      return { value: undefined, problems };
    }
    const { component, repairs } = repairPrototypeComponent(
      assignIds(value, problem),
    );
    for (const repair of repairs) {
      const detail = repairDetail(repair);
      const prefix =
        detail === undefined ? 'prototype:' : `prototype: ${detail}`;
      const lost =
        repair.dropped && repair.field === 'interactions'
          ? {
              loss: 'part' as const,
              ...(repair.id === undefined ? {} : { partId: repair.id }),
            }
          : undefined;
      problem(
        `${prefix} ${repair.dropped ? 'was dropped — ' : ''}${repair.message}`,
        detail,
        lost,
      );
    }
    if (component === null) {
      if (!problems.some((p) => p.loss === 'value')) {
        problems.push({
          code: 'invalid-attr',
          attr: 'prototype',
          message: 'prototype: nothing valid left',
          loss: 'value',
        });
      }
      return { value: undefined, problems };
    }
    return { value: component as unknown as CrystalAttrValue, problems };
  },
  read(components) {
    return ownPrototype(components) as unknown as CrystalAttrValue | undefined;
  },
  write(value, draft) {
    const { component, repairs } = repairPrototypeComponent(value);
    const [repair] = repairs;
    if (repair !== undefined) {
      const detail = repairDetail(repair);
      return `prototype: ${detail === undefined ? '' : `${detail} `}${repair.message}`;
    }
    // An empty component is no component: `read` prints nothing for one.
    if (draft.instance !== undefined) {
      delete draft.prototype;
      draft.instanceOverrides = {
        properties: withOwnPrototype(
          draft.instanceOverrides?.properties ?? [],
          component ?? undefined,
        ),
      };
    } else if (component === null) delete draft.prototype;
    else draft.prototype = component;
    return undefined;
  },
};
