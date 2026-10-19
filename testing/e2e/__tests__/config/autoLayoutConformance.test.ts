import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  AUTO_LAYOUT_CONFORMANCE,
  AUTO_LAYOUT_FLOWS,
} from '../../conformance/autoLayoutConformance.ts';

const source = () =>
  readFileSync(
    new URL(
      '../../specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
      import.meta.url,
    ),
    'utf8',
  );

test('the approved release journeys own each UI behavior once', () => {
  assert.deepEqual(
    AUTO_LAYOUT_FLOWS.map(({ id }) => id),
    ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7'],
  );
  const ids = AUTO_LAYOUT_FLOWS.flatMap(({ coverage }) => coverage);
  assert.equal(
    new Set(ids).size,
    ids.length,
    'a behavior has multiple E2E owners',
  );
  assert.deepEqual(
    [...ids].sort(),
    AUTO_LAYOUT_CONFORMANCE.filter(({ layer }) => layer === 'product-e2e')
      .map(({ id }) => id)
      .sort(),
  );
  assert.deepEqual(
    [...source().matchAll(/it\(title\('(F\d+)'\)/g)].map((match) => match[1]),
    AUTO_LAYOUT_FLOWS.map(({ id }) => id),
  );
});

test('release evidence has one executable observation per behavior', () => {
  const text = source();
  const tags = [...text.matchAll(/evidence\(\s*'([^']+)'\s*,/g)].map(
    (match) => match[1],
  );
  assert.equal(new Set(tags).size, tags.length);
  assert.deepEqual(
    [...tags].sort(),
    AUTO_LAYOUT_FLOWS.flatMap(({ coverage }) => coverage).sort(),
  );
  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(
    ({ layer }) => layer === 'product-e2e',
  )) {
    assert.ok(
      tags.includes(entry.id),
      `${entry.id} has no executed observation`,
    );
    assert.deepEqual(entry.profiles, ['web-chromium', 'macos-embedded']);
  }
  assert.equal(
    (text.match(/session\.reloadCurrentSession\(/g) ?? []).length,
    1,
    'persistence has one reload',
  );
  assert.doesNotMatch(
    text,
    /\bit\.skip\(|this\.skip\(|authorToken\(|createTokenSet\(/,
  );
  assert.doesNotMatch(
    text,
    /\bbrowser\.(?:execute|keys|performActions|action)\b/,
  );
});

test('the evidence inventory retains explicit, existing lower-layer owners', () => {
  const actual = AUTO_LAYOUT_CONFORMANCE.map(({ id }) => id);
  assert.equal(new Set(actual).size, actual.length);
  for (const entry of AUTO_LAYOUT_CONFORMANCE) {
    const [ownerPath, anchor] = entry.owner.split('#', 2);
    assert.ok(ownerPath && anchor, `${entry.id} has no concrete owner`);
    if (entry.layer === 'external-probe' || entry.layer === 'out-of-scope') {
      assert.deepEqual(entry.profiles, []);
      continue;
    }
    const path = new URL(`../../../../${ownerPath}`, import.meta.url);
    assert.ok(existsSync(path), `${entry.id}: ${ownerPath} is absent`);
    assert.ok(
      readFileSync(path, 'utf8').includes(anchor),
      `${entry.id}: ${anchor} is absent`,
    );
  }
});
