import { createHash } from "node:crypto";

export const issue = (code, detail) => ({ code, detail });

export function deterministicErrorDetail(error) {
  const name = error instanceof TypeError
    ? "TypeError"
    : error instanceof RangeError
      ? "RangeError"
      : "Error";
  return `${name}: internal validator execution failed`;
}

export function deepFreezeTask6Oracle(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const member of Object.values(value)) deepFreezeTask6Oracle(member);
    Object.freeze(value);
  }
  return value;
}

export function sha256Json(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function task6ExactJsonEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
