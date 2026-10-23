/**
 * The largest picture of one file kept on this device: the scene mirror plus
 * the fonts and images it names. modern-100k's is ~18 MB; a file whose picture
 * outgrows this opens with the placeholder, as before.
 */
export const SCENE_MIRROR_MAX_BYTES = 96 * 1024 * 1024;
