// A sample "universal" plugin used by the CLI test — exercises Core + Extended + a penpot-unavailable call.
export async function run(u: any): Promise<void> {
  await u.edit('Build card', (tx: any) => {
    const card = tx.createRectangle();
    card.width = 240;
    card.fills = [{ type: 'gradient', stops: [] }]; // gradient → radial degrades on figma; native on penpot/glaze
    return card.ref;
  });
  await u.setVariable('brand', '#f00'); // variables.set → unavailable on penpot
}
