// A sample "universal" plugin used by the CLI test — exercises Core + Extended + a penpot-unavailable call.
export async function run(u: any): Promise<void> {
  await u.edit('Build card', (tx: any) => {
    const card = tx.createRectangle();
    card.width = 240;
    card.fills = [{ type: 'gradient', stops: [] }]; // gradient → radial degrades on figma; native on penpot/crystal
    const set = tx.createVariableSet('Core');
    tx.createVariable(set, 'brand', { type: 'color', value: '#ff0000' });
    tx.booleanOp([]); // intentionally deferred on every host
    return card.ref;
  });
}
