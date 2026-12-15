/** The agent-turn page's script: the turn, driven by the scene host. */
import { startScene } from '../kit/runtime/host';
import { createAgentTurn } from './turn';

startScene(createAgentTurn(document));
