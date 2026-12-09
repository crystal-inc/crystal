import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import {
  collectAssets,
  fromWorkspace,
  pack,
  print,
  unpack,
} from '@repo/crystal-format';
import { save as hostSave } from '../../_setup/clientHost';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';
import { exportCrystalDocument } from '@/features/crystal-file/exportCrystal';
import { createWorkspaceFromCrystalFile } from '@/features/crystal-file/importCrystalFile';
import { fileOf, seededWorkspace } from './_crystalFixtures';

const created = new Set<string>();
afterEach(async () => {
  for (const id of created) await deleteDatabase(workspaceDbName(id));
  created.clear();
  vi.clearAllMocks();
});

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

describe('crystal export → import → export', () => {
  it.each([true, false])(
    'recovers a v1 file whose exporter omitted an override image (source layer present: %s)',
    async (hasLayer) => {
      const overrides = [
        {
          layerPath: ['photo'],
          property: {
            kind: 'component-field',
            component: 'image',
            path: ['src'],
          },
          value: { kind: 'value', value: 'alternate' },
        },
      ];
      const text = `<Crystal><Page id="p"><ComponentSet id="s" axes={[]} defaultVariant="v"><Variant id="v" variant={{}}>
      ${hasLayer ? '<Image id="original-image" layer="photo" src="original"/>' : ''}
      </Variant></ComponentSet><Instance id="i" of="v" ofSet="s" overrides={${JSON.stringify(overrides)}}/></Page></Crystal>`;
      const file = pack({
        text,
        images: new Map(hasLayer ? [['original', new Uint8Array([1])]] : []),
        fonts: [],
      });
      const result = await createWorkspaceFromCrystalFile(
        fileOf(file, 'older.crystal'),
        {
          catalog: createFakeWorkspaceCatalog().catalog,
          location: {
            kind: 'project',
            teamId: fakeTeamId,
            projectId: fakeProjectId,
          },
          generateId: () => `legacy-override-${hasLayer}`,
        },
      );
      created.add(result.workspaceId);
      result.dispose();
      const doc = await WorkspaceDoc.open({ workspaceId: result.workspaceId });
      try {
        const { snapshot: captured, missingOverrideImages } =
          await doc.captureRecoverySnapshot();
        expect(missingOverrideImages).toEqual(hasLayer ? ['alternate'] : []);
        const recovered = await WorkspaceDoc.createEphemeralFromSnapshot(
          captured,
          { imageStore: null },
        );
        try {
          expect(
            recovered.getPages()[0]!.sceneGraph.getNode('i')?.components
              .instanceOverrides?.properties,
          ).toEqual(overrides);
          expect(
            (await recovered.captureRecoverySnapshot()).missingOverrideImages,
          ).toEqual(missingOverrideImages);
          if (hasLayer) {
            await expect(recovered.captureEmbeddedSnapshot()).rejects.toThrow(
              'alternate',
            );
            expect(result.warnings).toEqual([
              expect.objectContaining({
                reason: expect.stringContaining('alternate'),
              }),
            ]);
          }
          const assets = await collectAssets(
            recovered,
            fromWorkspace(recovered),
          );
          expect(assets.images).toEqual(
            new Map(hasLayer ? [['original', new Uint8Array([1])]] : []),
          );
          recovered.addImage('alternate', new Uint8Array([2]));
          expect(
            (await recovered.captureRecoverySnapshot()).missingOverrideImages,
          ).toEqual([]);
          expect(
            (
              await collectAssets(recovered, fromWorkspace(recovered))
            ).images.get('alternate'),
          ).toEqual(new Uint8Array([2]));
        } finally {
          await recovered.destroy();
        }
      } finally {
        await doc.destroy();
      }
    },
  );

  it('exports a zip whose design.crystal re-imports to a byte-identical print, with the image restored', async () => {
    const { doc, imageBytes } = await seededWorkspace();
    let saved: Uint8Array | null = null;
    hostSave.mockImplementationOnce(async (data) => {
      saved = data as Uint8Array;
      return 'saved';
    });
    expect(await exportCrystalDocument(doc, 'Seed')).toBe('saved');
    expect(hostSave).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'Seed.crystal',
      'application/zip',
    );
    const unpacked = unpack(saved!);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    expect(unpacked.bundle.text).toBe(print(fromWorkspace(doc)));

    const fake = createFakeWorkspaceCatalog();
    const result = await createWorkspaceFromCrystalFile(
      fileOf(saved!, 'Seed.crystal'),
      {
        catalog: fake.catalog,
        location: {
          kind: 'project',
          teamId: fakeTeamId,
          projectId: fakeProjectId,
        },
        generateId: () => 'crystal-ws',
      },
    );
    created.add(result.workspaceId);
    expect(result.warnings).toEqual([]);
    const imported = await WorkspaceDoc.open({
      workspaceId: result.workspaceId,
    });
    expect(print(fromWorkspace(imported))).toBe(unpacked.bundle.text);
    expect(imported.getImage('sha256:img')).toEqual(imageBytes);
    expect(imported.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Library',
    ]);
    await imported.destroy();
    result.dispose();
    await doc.destroy();
  });
});
