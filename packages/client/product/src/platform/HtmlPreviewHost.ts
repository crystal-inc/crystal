/** The platform owns preview resources and their lifetime. */
export interface HtmlPreviewHost {
  /** Starts opening synchronously so browser hosts retain the click's user activation. */
  open(html: string): Promise<void>;
  dispose?(): void;
}
