import {
  holdsStill,
  stillInputs,
  type ProgramDefinition,
  type ProgramInputValue,
} from '@repo/paint';

/** A use of a program by its inputs. */
type Inputs = Readonly<Record<string, ProgramInputValue>>;

const readsTheClock = (source: string) => /\btime\b/.test(source);

/**
 * Whether a use of `def` changes between frames: it reads the `time` built-in,
 * and its inputs do not hold it still. The canvas stops redrawing by the same
 * rule. The source is read once, for every use.
 */
export function programMoves(
  def: ProgramDefinition,
): (inputs: Inputs) => boolean {
  if (def.pass && readsTheClock(def.pass.source)) return () => true;
  if (!readsTheClock(def.source)) return () => false;
  const still = stillInputs(
    def.source,
    def.inputs.map(({ name }) => name),
  );
  return (inputs) => !holdsStill(def, still, inputs);
}
