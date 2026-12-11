import { startScene } from '../kit/runtime/host';
import { createHeroEditor } from './hero';

startScene(createHeroEditor(document));
