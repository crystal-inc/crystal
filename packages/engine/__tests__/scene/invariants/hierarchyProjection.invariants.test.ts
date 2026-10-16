import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import { projectParentLinks } from '../../../src/scene/hierarchyProjection';

it.prop([
  fc.array(fc.nat(), { maxLength: 30 }),
  fc.array(fc.integer({ min: -3, max: 100 }), { maxLength: 50 }),
])(
  'projecting appended parent links matches projecting the complete rooted forest',
  (oldRows, addedRows) => {
    const old = new Map<string, { parentId: unknown }>();
    oldRows.forEach((value, i) =>
      old.set(`old-${i}`, {
        parentId: i === 0 || value % 3 === 0 ? null : `old-${value % i}`,
      }),
    );
    const ids = [...old.keys(), ...addedRows.map((_, i) => `new-${i}`)];
    const added = new Map<string, { parentId: unknown }>();
    addedRows.forEach((value, i) =>
      added.set(`new-${i}`, {
        parentId:
          value === -3
            ? null
            : value === -2
              ? 42
              : value === -1
                ? 'missing'
                : ids[value % ids.length],
      }),
    );
    const all = new Map([...old, ...added]);
    const expected = projectParentLinks(all);
    const actual = new Map([
      ...[...old].map(([id, node]) => [id, node.parentId] as const),
      ...projectParentLinks(
        added,
        (_id, node) => node.parentId,
        (id) => all.has(id),
      ),
    ]);
    expect(actual).toEqual(expected);
  },
);
