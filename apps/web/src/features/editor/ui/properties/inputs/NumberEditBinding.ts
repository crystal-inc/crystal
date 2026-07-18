/** Domain-owned lifecycle for number fields whose preview is semantic. */
export interface NumberEditBinding {
  begin(): void;
  write(value: number): void;
  end(): void;
  cancel(): void;
}
