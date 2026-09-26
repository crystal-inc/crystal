import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import { emptyDocument, MAX_CONTAINER_BYTES, pack, print } from '@repo/crystal-format';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../workspace-catalog/_fakeCatalog';
import { CrystalImportError, importCrystalFile } from '@/features/crystal-file';
import { fileOf, removeZipEntry, seededBundleBytes } from './_crystalFixtures';

const location = { kind: 'project' as const, teamId: fakeTeamId, projectId: fakeProjectId };
const created = new Set<string>();
afterEach(async () => {
  for (const id of created) {
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(id));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  }
  created.clear();
});

const crystalText = (body: string) =>
  `<Crystal version="1" baseFontSize={16}>\n  <Page id="p1" name="Home">\n${body}  </Page>\n</Crystal>\n`;

describe('importCrystalFile', () => {
  it('registers the workspace under the file name, case-insensitively', async () => {
    const fake = createFakeWorkspaceCatalog();
    const result = await importCrystalFile(fileOf(await seededBundleBytes(), 'Launch.CRYSTAL'), {
      catalog: fake.catalog,
      location,
      generateId: () => 'id-1',
      now: () => 50,
    });
    created.add(result.workspaceId);
    result.dispose();
    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
      id: 'id-1',
      name: 'Launch',
      location,
      actorId: fakeUserId,
      at: 50,
    });
  });

  it('reports rounded geometry and still imports', async () => {
    const fake = createFakeWorkspaceCatalog();
    const bytes = pack({
      text: crystalText('    <Rect id="a" name="A" x={12.5} y={0} w={100} h={40.25} />\n'),
      images: new Map(),
      fonts: [],
    });
    const result = await importCrystalFile(fileOf(bytes, 'r.crystal'), {
      catalog: fake.catalog,
      location,
      generateId: () => 'id-2',
    });
    created.add(result.workspaceId);
    expect(result.warnings).toEqual([
      { feature: 'Geometry', reason: '2 fractional position/size values were rounded to whole pixels.' },
    ]);
    const doc = await WorkspaceDoc.open({ workspaceId: 'id-2' });
    expect(doc.getPages()[0]!.sceneGraph.getNode('a')?.components.transform.x).toBe(13);
    await doc.destroy();
    result.dispose();
  });

  it('refuses a malformed container and a strict-parse failure without creating a workspace', async () => {
    const fake = createFakeWorkspaceCatalog();
    await expect(
      importCrystalFile(fileOf(new Uint8Array([1, 2, 3]), 'x.crystal'), { catalog: fake.catalog, location }),
    ).rejects.toBeInstanceOf(CrystalImportError);
    const bad = pack({
      text: crystalText('    <Rect id="a" x={1} y={0} w={10} h={10}\n'),
      images: new Map(),
      fonts: [],
    });
    await expect(
      importCrystalFile(fileOf(bad, 'y.crystal'), { catalog: fake.catalog, location }),
    ).rejects.toMatchObject({ code: 'parse' });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a container whose manifest names an image the zip lacks', async () => {
    const fake = createFakeWorkspaceCatalog();
    const good = pack({ text: crystalText(''), images: new Map([['sha256:x', new Uint8Array([1])]]), fonts: [] });
    const tampered = removeZipEntry(good, 'assets/images/sha256:x');
    await expect(
      importCrystalFile(fileOf(tampered, 'z.crystal'), { catalog: fake.catalog, location }),
    ).rejects.toMatchObject({ code: 'container' });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a design with no pages, which the editor could not open', async () => {
    const fake = createFakeWorkspaceCatalog();
    const bytes = pack({ text: print(emptyDocument()), images: new Map(), fonts: [] });
    await expect(
      importCrystalFile(fileOf(bytes, 'empty.crystal'), { catalog: fake.catalog, location }),
    ).rejects.toMatchObject({ code: 'parse', message: 'design.crystal has no pages' });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a file larger than the container limit without reading it', async () => {
    const fake = createFakeWorkspaceCatalog();
    const file = fileOf(await seededBundleBytes(), 'huge.crystal');
    Object.defineProperty(file, 'size', { value: MAX_CONTAINER_BYTES + 1 });
    const read = vi.spyOn(file, 'arrayBuffer');
    await expect(
      importCrystalFile(file, { catalog: fake.catalog, location }),
    ).rejects.toMatchObject({ code: 'container' });
    expect(read).not.toHaveBeenCalled();
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('turns an apply rejection into a warning and still creates the workspace', async () => {
    const fake = createFakeWorkspaceCatalog();
    // A Section may only live under a Section or at root; nesting it under a Rect is rejected by canAcceptChild.
    const bytes = pack({
      text: crystalText(
        '    <Rect id="r" name="R" x={0} y={0} w={10} h={10}>\n      <Section id="s" name="S" x={0} y={0} w={5} h={5} />\n    </Rect>\n',
      ),
      images: new Map(),
      fonts: [],
    });
    const result = await importCrystalFile(fileOf(bytes, 'w.crystal'), {
      catalog: fake.catalog,
      location,
      generateId: () => 'id-3',
    });
    created.add(result.workspaceId);
    expect(
      result.warnings.some(
        (warning) => warning.feature === 'Import' && warning.reason.startsWith('cannot-accept-child'),
      ),
    ).toBe(true);
    result.dispose();
  });
});
