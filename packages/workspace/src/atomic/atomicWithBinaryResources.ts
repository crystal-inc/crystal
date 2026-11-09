import type {
  WorkspaceBinaryResourceBundle,
  WorkspaceDoc,
} from '../design-document/WorkspaceDoc';

function copyResources(
  resources: WorkspaceBinaryResourceBundle,
): WorkspaceBinaryResourceBundle {
  return {
    fonts: resources.fonts.map((font) => ({
      ...font,
      bytes: font.bytes.slice(),
    })),
    images: resources.images.map(({ id, bytes }) => ({
      id,
      bytes: bytes.slice(),
    })),
  };
}

/**
 * Run one labeled action whose out-of-undo font/image cache writes must commit or roll back with
 * the tracked document writes in `fn`.
 *
 * Opening the action belongs to the atomic mechanism, while `WorkspaceDoc` owns the private
 * registries and their exact compensation. Inputs are copied before the action enters its queue,
 * so caller mutation while another action is ahead cannot change what this action stages.
 */
export function atomicWithBinaryResources<T>(
  doc: WorkspaceDoc,
  label: string,
  resources: WorkspaceBinaryResourceBundle,
  fn: () => T | Promise<T>,
): Promise<T> {
  doc.assertPersistenceCapacity(
    resources.fonts.reduce((size, font) => size + font.bytes.byteLength, 0) +
      resources.images.reduce(
        (size, image) => size + image.bytes.byteLength,
        0,
      ),
  );
  const staged = copyResources(resources);
  return doc.atomic(label, () => {
    doc.stageBinaryResourcesForAtomic(staged);
    return fn();
  });
}
