#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/api_usage');
const days = Number(process.argv[2]) || 30;
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().slice(-days) : [];
if (!files.length) { console.log('还没有用量记录。'); process.exit(0); }
let tr = 0; let tw = 0;
for (const f of files) {
  try { const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); tr += Number(d.read || 0); tw += Number(d.write || 0); console.log(`${f.replace('.json','')}  读 ${d.read || 0}  写 ${d.write || 0}`); } catch (_) { /* skip */ }
}
console.log(`合计（最近 ${files.length} 天）：读 ${tr}  写 ${tw}  总 ${tr + tw}`);