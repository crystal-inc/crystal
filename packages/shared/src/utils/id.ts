let idCounter = 0;
let idGenerator: () => string = () => `${++idCounter}`;

export function setIdGenerator(fn: () => string): void {
  idGenerator = fn;
}

export function generateId(): string {
  return idGenerator();
}
