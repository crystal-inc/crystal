import { appendFileSync } from "node:fs";

const [ledgerPath] = process.argv.slice(2);
if (ledgerPath === undefined) {
  throw new Error("Expected <ledger-path>");
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    appendFileSync(ledgerPath, `${signal}\n`);
    process.kill(process.pid, signal);
  });
}

appendFileSync(ledgerPath, "ready\n");

setInterval(() => undefined, 1_000);
