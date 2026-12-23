#!/usr/bin/env node
// Runs the shared kit script of the sibling skill qa-kit-inherit with "update" (same script, one place to maintain).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = fs.realpathSync(path.dirname(fileURLToPath(import.meta.url)));
const kit = path.resolve(here, '..', '..', 'qa-kit-inherit', 'scripts', 'qa-kit.mjs');
if (!fs.existsSync(kit)) { console.error(`qa-kit.mjs not found next to this skill: ${kit}`); process.exit(2); }
process.argv.splice(2, 0, 'update');
await import(pathToFileURL(kit).href);
