// Create a portable ZIP from an explicit allowlist. The caller supplies a fresh output path.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
const root = fileURLToPath(new URL('.', import.meta.url)),
  target = path.resolve(process.argv[2] || 'restovector-core.zip');
if (fs.existsSync(target)) throw Error('Выберите новое имя ZIP.');
execFileSync(
  'python3',
  [
    '-c',
    `import sys,zipfile,pathlib
root=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2],'x',zipfile.ZIP_DEFLATED) as z:
 for name in ['server','dist','docs','README.md','start-windows.cmd']:
  base=root/name
  assert base.exists(),name
  for p in sorted(base.rglob('*') if base.is_dir() else [base]):
   if p.is_file():
    member=zipfile.ZipInfo(p.relative_to(root).as_posix())
    member.create_system=3
    member.external_attr=0o100644 << 16
    z.writestr(member,p.read_bytes(),compress_type=zipfile.ZIP_DEFLATED)
`,
    root,
    target,
  ],
  { stdio: 'inherit' },
);
