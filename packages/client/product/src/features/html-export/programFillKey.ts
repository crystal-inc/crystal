/** The still of one program fill, keyed as `HtmlExportResources.programFill` asks. */
export const programFillKey = (nodeId: string, fillIndex: number): string =>
  `${nodeId}#${fillIndex}`;
