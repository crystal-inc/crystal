import { FrontierEvaluatorPanel } from './FrontierEvaluatorPanel';
import { frontierEvaluatorFixtureState } from './frontierEvaluatorFixture';

export function FrontierEvaluatorRoute() {
  return <FrontierEvaluatorPanel state={frontierEvaluatorFixtureState} />;
}
