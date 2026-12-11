/**
 * Record a scene frame by frame, for video tools and review.
 *
 *   pnpm --filter landing scenes:capture <id> [--fps 60] [--size 1280x780]
 *     [--scale 2] [--from ms] [--to ms] [--origin http://localhost:3001]
 *
 * Writes apps/landing/scenes-out/<id>/frame-00001.png… and, when ffmpeg is on
 * PATH, apps/landing/scenes-out/<id>.mp4 (H.264, yuv420p). Each frame is the
 * scene seeked to its exact time, so the recording never drops a frame.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_ORIGIN,
  launch,
  openScene,
  parseArgs,
  sceneInfo,
  seek,
} from '../scenes/kit/browser.mjs';
import { paths } from '../scenes/kit/build.mjs';

const { positional, flags } = parseArgs(process.argv.slice(2));
const [id] = positional;
if (!id) {
  console.error(
    'Usage: scenes:capture <id> [--fps 60] [--size 1280x780] [--scale 2] [--from ms] [--to ms]',
  );
  process.exit(1);
}
const fps = Number(flags.fps ?? 60);
const [width, height] = (flags.size ?? '1280x780').split('x').map(Number);
const scale = Number(flags.scale ?? 2);

const browser = await launch();
try {
  const page = await openScene(browser, {
    origin: flags.origin ?? DEFAULT_ORIGIN,
    id,
    width,
    height,
    scale,
  });
  const { duration } = await sceneInfo(page);
  const from = Number(flags.from ?? 0);
  const to = Math.min(Number(flags.to ?? duration), duration);
  const out = join(paths.landing, 'scenes-out', id);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  const count = Math.floor(((to - from) * fps) / 1000) + 1;
  for (let frame = 0; frame < count; frame += 1) {
    await seek(page, from + (frame * 1000) / fps);
    await page.screenshot({
      path: join(out, `frame-${String(frame + 1).padStart(5, '0')}.png`),
    });
  }
  console.log(`${id}: ${count} frames → ${out}`);

  if (spawnSync('ffmpeg', ['-version']).status === 0) {
    const video = join(paths.landing, 'scenes-out', `${id}.mp4`);
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-framerate',
      String(fps),
      '-i',
      join(out, 'frame-%05d.png'),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '16',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      video,
    ]);
    console.log(`${id}: video → ${video}`);
  } else {
    console.log('ffmpeg is not on PATH; skipped the video.');
  }
} finally {
  await browser.close();
}
