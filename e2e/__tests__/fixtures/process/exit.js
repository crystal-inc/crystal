import { appendFileSync } from "node:fs";

const [ledgerPath, label, exitCodeValue = "0", delayValue = "0"] =
  process.argv.slice(2);

if (ledgerPath === undefined || label === undefined) {
  throw new Error("Expected <ledger-path> and <label>");
}

appendFileSync(ledgerPath, `${label}:started\n`);
console.log(`${label}:stdout`);
console.error(`${label}:stderr`);

const delay = Number(delayValue);
if (delay > 0) {
  await new Promise((resolve) => setTimeout(resolve, delay));
}

appendFileSync(ledgerPath, `${label}:finished\n`);
process.exitCode = Number(exitCodeValue);
