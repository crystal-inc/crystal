import { prepareCrystalImportTask } from '@/features/crystal-file/background/prepareCrystalImport';
import { convertFigFileTask } from '@/features/figma-import/background/convertFigFile';
import { convertCapturedPageTask } from '@/features/web-import/background/convertCapturedPage';
import type { BackgroundTask } from './backgroundTask';

/** Every task the background worker can run. Add a task here once it exists. */
export const BACKGROUND_TASKS: readonly BackgroundTask<never, unknown, unknown>[] = [
  convertCapturedPageTask,
  convertFigFileTask,
  prepareCrystalImportTask,
];
