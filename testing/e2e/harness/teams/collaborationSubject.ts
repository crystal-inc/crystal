import { MAIN_LAYERS_ACCESSIBLE_NAME } from '../editor/inspector.ts';
import { TEAMS_TIMEOUT, xpathLiteral, type teamsUi } from './catalog.ts';

/** The fresh collaboration document contains one rectangle, named by its actual Inspector. */
export interface CollaborationSubject {
  readonly name: string;
  readonly layerSelector: string;
  readonly layersSelector: string;
}

export async function readCollaborationSubject(
  ui: ReturnType<typeof teamsUi>,
): Promise<CollaborationSubject> {
  const selected = ui.control('Rename selected layer');
  await selected.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  const name = await selected.getText();
  if (!name.trim())
    throw new Error(
      'Created collaboration subject must expose its actual selected name',
    );
  const layersSelector = `//*[@role='tree'][@aria-label=${xpathLiteral(MAIN_LAYERS_ACCESSIBLE_NAME)}]//*[@role='treeitem']`;
  const layers = await ui.driver.$$(layersSelector).getElements();
  if (
    layers.length !== 1 ||
    (await layers[0]!.getAttribute('aria-label')) !== name
  )
    throw new Error(
      'Fresh collaboration fixture must expose exactly its one actual selected subject',
    );
  const layerSelector = `${layersSelector}[@aria-label=${xpathLiteral(name)}]`;
  await ui.driver.$(layerSelector).waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  return { name, layerSelector, layersSelector };
}
