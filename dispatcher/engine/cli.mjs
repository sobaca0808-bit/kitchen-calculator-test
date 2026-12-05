import { run } from './manager.mjs';
try {
  let s = '';
  for await (const b of process.stdin) s += b;
  const { root, op, args } = JSON.parse(s.trim());
  console.log(JSON.stringify(await run(root, op, args)));
} catch (e) {
  console.log(JSON.stringify({ error: e.message }));
  process.exitCode = 1;
}
