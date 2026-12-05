// Fault injection is confined to this isolated manager process. The supervised server runs normally.
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../engine/manager.mjs';
const [root, zip, mode] = process.argv.slice(2);
const rename = fs.renameSync;
fs.renameSync = function (from, to, ...rest) {
  if (
    mode === 'crash' &&
    path.basename(to) === 'sm.json' &&
    JSON.parse(fs.readFileSync(from)).version === '0.2.0'
  )
    process.exit(81);
  const result = rename.call(this, from, to, ...rest);
  if (mode === 'fail' && path.basename(from) === 'next' && path.basename(to) === 'Program') {
    // The reviewed server entry becomes unreadable before the new process can launch.
    fs.renameSync(path.join(to, 'server', 'start.mjs'), path.join(to, 'server', 'unavailable.mjs'));
  }
  return result;
};
try {
  await run(root, 'update', { zip });
} catch (e) {
  console.error(e.message);
  process.exitCode = 82;
}
