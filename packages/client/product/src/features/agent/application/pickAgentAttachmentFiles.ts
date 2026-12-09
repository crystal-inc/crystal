import { getClientHost, type PickedFile } from '@/platform';
import { RASTER_IMAGE_EXTENSIONS } from '@/shared/images/imageFileExtensions';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';

/** Extensions a host without local file references offers for an agent message. */
export const UPLOADABLE_EXTENSIONS = [
  ...RASTER_IMAGE_EXTENSIONS,
  'svg',
  'txt',
  'md',
  'markdown',
  'csv',
  'html',
  'htm',
  'json',
];

/**
 * The picker behind every "Add images or files" of an agent prompt. A host that hands out local
 * file references (the device agent reads them in place) takes any file; otherwise the picker is
 * limited to what an upload carries. `null` when nothing was picked.
 */
export function pickAgentAttachmentFiles(): Promise<
  readonly PickedFile[] | null
> {
  return pickFilesWithFeedback({
    selection: 'multiple',
    ...(getClientHost().files.exposesLocalFileReferences
      ? {}
      : {
          filters: [
            {
              label: 'Images and text files',
              extensions: UPLOADABLE_EXTENSIONS,
            },
          ],
        }),
  });
}
