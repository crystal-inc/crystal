/** The order wire options are attempted in. Root (selected) questions fill
 * DEPTH-FIRST — every round of one root before the next root starts — because
 * breadth-first alone let round 0 alone exhaust the byte budget, leaving the
 * selection with one option per question; descendants then fill
 * BREADTH-FIRST, round by round, exactly as before. */
export function fillOrder(
  rootIndices: readonly number[],
  descendantIndices: readonly number[],
  maxRounds: number,
): (readonly [index: number, round: number])[] {
  const pairs: (readonly [index: number, round: number])[] = [];
  for (const index of rootIndices)
    for (let round = 0; round < maxRounds; round++) pairs.push([index, round]);
  for (let round = 0; round < maxRounds; round++)
    for (const index of descendantIndices) pairs.push([index, round]);
  return pairs;
}
