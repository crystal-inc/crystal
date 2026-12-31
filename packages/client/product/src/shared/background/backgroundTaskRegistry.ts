import { packCrystalFileTask } from '@/features/crystal-file/background/packCrystalFile';
import { prepareCrystalImportTask } from '@/features/crystal-file/background/prepareCrystalImport';
import { convertFigFileTask } from '@/features/figma-import/background/convertFigFile';
import {
  convertFigmaClipboardTask,
  figmaClipboardLeadTask,
} from '@/features/figma-import/background/convertFigmaClipboard';
import {
  convertFigmaLinkTask,
  figmaPictureRefsTask,
} from '@/features/figma-import/background/convertFigmaLink';
import { parsePenpotFileTask } from '@/features/penpot-import/background/parsePenpotFile';
import { convertImageTask } from '@/shared/images/convertImageTask';
import { convertCapturedPageTask } from '@/features/web-import/background/convertCapturedPage';
import type { BackgroundTask } from './backgroundTask';

/** Every task the background worker can run. Add a task here once it exists. */
export const BACKGROUND_TASKS: readonly BackgroundTask<
  never,
  unknown,
  unknown
>[] = [
  convertCapturedPageTask,
  convertFigFileTask,
  convertFigmaClipboardTask,
  convertFigmaLinkTask,
  figmaClipboardLeadTask,
  figmaPictureRefsTask,
  convertImageTask,
  packCrystalFileTask,
  prepareCrystalImportTask,
  parsePenpotFileTask,
];
