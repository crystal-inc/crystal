import { applyPatch, diff, fromWorkspace, parse } from '@repo/crystal-format';
import { computeImageHash } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';

export async function installLegacyImageOverride(source: WorkspaceDoc) {
  const pageId = source.getPages()[0]!.id;
  const image = computeImageHash(new Uint8Array([7]));
  const overrides = [
    {
      layerPath: ['photo'],
      property: { kind: 'component-field', component: 'image', path: ['src'] },
      value: { kind: 'value', value: image },
    },
  ];
  const parsed = parse(
    `<Crystal><Page id="${pageId}"><ComponentSet id="s" axes={[]} defaultVariant="v"><Variant id="v" variant={{}}>
    <Image id="base" layer="photo" src="original"/></Variant></ComponentSet><Instance id="inst" of="v" ofSet="s" overrides={${JSON.stringify(overrides)}}/></Page></Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw Error('Invalid fixture');
  // An old importer saved the scene and the original image, with no record of the omission.
  source.addImage('original', new Uint8Array([1]));
  const applied = await applyPatch(
    source,
    diff(fromWorkspace(source), parsed.doc),
    { label: 'Legacy import' },
  );
  if (applied.rejected.length) throw Error('Could not import recovery fixture');
  return { image, overrides, pageId };
}
