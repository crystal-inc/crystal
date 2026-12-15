/** The agent-build page's script: the build, driven by the scene host. */
import { startScene } from '../kit/runtime/host';
import { createAgentBuild } from './build';

startScene(createAgentBuild(document));
