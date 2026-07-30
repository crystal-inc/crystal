import {
  TEXT_FIXTURE,
  createTextAndExpectProperties,
  prepareIndependentTextCase,
  runTextCreationCase,
  withFontSize,
} from './_textPropertiesTestKit.ts';

describe('editor text creation properties — special source contexts', () => {
  for (const source of [
    { name: TEXT_FIXTURE.hidden, fontSize: 33 },
    { name: TEXT_FIXTURE.locked, fontSize: 33 },
  ]) {
    it(`TXT-DEF-030 — ${source.name} selected through Layers captures normally`, async () => {
      await runTextCreationCase(async (harness) => {
        await prepareIndependentTextCase(harness);

        await harness.editor.selectLayerPath([source.name]);

        await createTextAndExpectProperties(
          harness,
          withFontSize(source.fontSize),
          {
            slot: 'primary',
            isolation: 'in-place',
          },
        );
      });
    });
  }

  it('TXT-DEF-031 — text inside an instance captures like ordinary text', async () => {
    await runTextCreationCase(async (harness) => {
      await prepareIndependentTextCase(harness);

      await harness.editor.selectLayerPath([
        'E2E text component instance',
        TEXT_FIXTURE.inInstance,
      ]);

      await createTextAndExpectProperties(harness, withFontSize(27), {
        slot: 'primary',
        isolation: 'in-place',
      });
    });
  });
});
