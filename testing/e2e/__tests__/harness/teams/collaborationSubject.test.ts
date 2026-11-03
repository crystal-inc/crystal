import assert from 'node:assert/strict';
import test from 'node:test';
import { readCollaborationSubject } from '../../../harness/teams/collaborationSubject.ts';
import { MAIN_LAYERS_ACCESSIBLE_NAME } from '../../../harness/editor/inspector.ts';
import { teamsUi, xpathLiteral } from '../../../harness/teams/catalog.ts';

function fixture(name: string, layerNames = [name]) {
  const queries: string[] = [];
  const ui = {
    control(label: string) {
      assert.equal(label, 'Rename selected layer');
      return {
        async waitForDisplayed() {},
        async getText() {
          return name;
        },
      };
    },
    driver: {
      $$(selector: string) {
        queries.push(selector);
        return {
          getElements: async () =>
            layerNames.map((label) => ({
              async getAttribute(attribute: string) {
                assert.equal(attribute, 'aria-label');
                return label;
              },
            })),
        };
      },
      $(selector: string) {
        queries.push(selector);
        return { async waitForDisplayed() {} };
      },
    },
  };
  return { ui: ui as unknown as ReturnType<typeof teamsUi>, queries };
}

for (const name of ['Rectangle 17', `Peer's "rectangle"`]) {
  test(`collaboration subject preserves the actual selected name ${JSON.stringify(name)} through current Main layers`, async () => {
    const f = fixture(name);
    const subject = await readCollaborationSubject(f.ui);
    assert.equal(subject.name, name);
    assert.ok(
      subject.layersSelector.includes(
        xpathLiteral(MAIN_LAYERS_ACCESSIBLE_NAME),
      ),
    );
    assert.equal(
      subject.layerSelector,
      `${subject.layersSelector}[@aria-label=${xpathLiteral(name)}]`,
    );
    assert.deepEqual(f.queries, [
      subject.layersSelector,
      subject.layerSelector,
    ]);
  });
}

test('collaboration subject rejects missing, ambiguous, or mismatched public identity instead of guessing Rectangle', async () => {
  for (const [name, layers] of [
    ['', []],
    ['Rectangle 1', ['Rectangle 1', 'Rectangle 2']],
    ['Rectangle 1', ['Different selection']],
  ] as const) {
    await assert.rejects(
      readCollaborationSubject(fixture(name, [...layers]).ui),
      /actual selected name|one actual selected subject/,
    );
  }
});
