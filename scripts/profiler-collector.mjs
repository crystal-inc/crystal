#!/usr/bin/env node
// DEV-only profiler metrics collector.
//
// Receives `POST /ingest` (JSON body, permissive CORS) from apps/web's
// `metricsStream` (enabled with the `?stream` URL param) and appends each frame
// as ONE NDJSON line to OUT (truncated on start). Tail/read OUT to watch the
// live per-frame profiler feed without driving the browser.
//
//   PORT=8787 OUT=/tmp/profiler-stream.ndjson node scripts/profiler-collector.mjs
import http from 'node:http';
import fs from 'node:fs';

const PORT = Number(process.env.PORT || 8787);
const OUT = process.env.OUT || '/tmp/profiler-stream.ndjson';

fs.writeFileSync(OUT, ''); // fresh session
const out = fs.createWriteStream(OUT, { flags: 'a' });
let count = 0;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (d) => {
      body += d;
    });
    req.on('end', () => {
      out.write(body.replace(/\n/g, ' ') + '\n');
      count++;
      res.writeHead(204);
      res.end();
    });
    return;
  }
  res.writeHead(200);
  res.end(`profiler-collector: ${count} frames -> ${OUT}\n`);
});

server.listen(PORT, () => {
  console.error(`[profiler-collector] http://localhost:${PORT}  ->  ${OUT}  (truncated on start)`);
});
