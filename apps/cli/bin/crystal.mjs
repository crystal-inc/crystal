#!/usr/bin/env node
// `crystal` — runs the command line from its TypeScript source.
import { register } from 'tsx/esm/api';

register();
await import('../src/main.ts');
