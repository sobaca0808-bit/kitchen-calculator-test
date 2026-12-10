import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
export { fs, path, randomUUID };
export const profile = JSON.parse(
  fs.readFileSync(new URL('../profiles/restovector.json', import.meta.url)),
);
export const hash = (b) => createHash('sha256').update(b).digest('hex');
export function need(ok, msg) {
  if (!ok) throw Error(msg);
}
export function clean(p) {
  need(typeof p === 'string' && path.isAbsolute(p), 'Укажите абсолютный путь.');
  p = path.resolve(p);
  for (let n = p; ; n = path.dirname(n)) {
    if (fs.lstatSync(n, { throwIfNoEntry: false })?.isSymbolicLink())
      need(false, 'Ссылки и точки соединения в путях не поддерживаются.');
    if (n === path.dirname(n)) break;
  }
  return p;
}
export function inside(a, b) {
  const r = path.relative(a, b);
  return !r || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r));
}
export function atomic(p, value) {
  const t = p + '.' + randomUUID() + '.tmp';
  const f = fs.openSync(t, 'wx', 0o600);
  try {
    fs.writeFileSync(f, JSON.stringify(value, null, 2));
    fs.fsyncSync(f);
  } finally {
    fs.closeSync(f);
  }
  fs.renameSync(t, p);
}
export function json(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
export function space(p, size) {
  const d = fs.statfsSync(p);
  need(d.bavail * d.bsize > size + 16 * 1024 * 1024, 'Недостаточно свободного места.');
}
export function identify(dir) {
  clean(dir);
  for (const [version, release] of Object.entries(profile.releases)) {
    const start = path.join(dir, profile.entry);
    if (
      !fs.existsSync(start) ||
      hash(fs.readFileSync(clean(start))) !== release.files[profile.entry][1]
    )
      continue;
    verify(dir, version);
    return version;
  }
  throw Error('Программа не совпадает с проверенной сборкой РестоВектора.');
}
export function verify(dir, version) {
  const files = profile.releases[version]?.files;
  need(files, 'Неподдерживаемая версия.');
  // Foreign modules, package scopes or extra assets must not participate in startup.
  for (const sub of ['server', 'dist']) {
    for (const n of fs.readdirSync(clean(path.join(dir, sub)), { recursive: true })) {
      const key = sub + '/' + String(n).split(path.sep).join('/');
      if (!fs.statSync(clean(path.join(dir, key))).isDirectory())
        need(Object.hasOwn(files, key), 'Посторонний файл программы.');
    }
  }
  need(!fs.existsSync(path.join(dir, 'package.json')), 'Неизвестная область модулей.');
  for (const [name, [size, sha]] of Object.entries(files)) {
    const f = clean(path.join(dir, name));
    need(
      fs.statSync(f).size === size && hash(fs.readFileSync(f)) === sha,
      'Нарушена целостность: ' + name,
    );
  }
}
export function copyProgram(from, to, version) {
  verify(from, version);
  for (const name of Object.keys(profile.releases[version].files)) {
    const dest = path.join(to, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(from, name), dest, fs.constants.COPYFILE_EXCL);
  }
  verify(to, version);
}
export function unpack(zip, dest) {
  need(fs.statSync(clean(zip)).size < 32 * 1024 * 1024, 'Нужен внутренний ZIP программы до 32 МБ.');
  const buf = fs.readFileSync(zip),
    sha = hash(buf);
  const match = Object.entries(profile.releases).find(([, r]) => r.sha256 === sha);
  need(
    match,
    'ZIP повреждён или отсутствует в доверенном каталоге. Выберите внутренний ZIP РестоВектора.',
  );
  const [version, { files }] = match;
  if (!dest) return version;
  space(
    path.dirname(dest),
    Object.values(files).reduce((s, [n]) => s + n, 0),
  );
  fs.mkdirSync(dest);
  let i = 0;
  const seen = new Set();
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const compressed = buf.readUInt32LE(i + 18),
      size = buf.readUInt32LE(i + 22),
      len = buf.readUInt16LE(i + 26);
    const name = buf.toString('utf8', i + 30, i + 30 + len),
      pos = i + 30 + len + buf.readUInt16LE(i + 28);
    need(
      Object.hasOwn(files, name) && !seen.has(name) && size === files[name][0],
      'Неверная структура ZIP.',
    );
    need(
      buf.readUInt16LE(i + 8) === 8 && inside(dest, path.resolve(dest, name)),
      'Небезопасная запись ZIP.',
    );
    const bytes = inflateRawSync(buf.subarray(pos, pos + compressed), {
      maxOutputLength: Math.max(size, 1),
    });
    need(hash(bytes) === files[name][1], 'Неверная контрольная сумма файла.');
    const target = path.join(dest, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx' });
    seen.add(name);
    i = pos + compressed;
  }
  verify(dest, version);
  return version;
}

export function privateDir(dir, systemLauncher) {
  clean(dir);
  if (process.platform === 'win32' && systemLauncher) {
    try {
      execFileSync(systemLauncher, ['--private-dir'], {
        env: { ...process.env, SM_PRIVATE_PATH: dir }, encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 15000,
      });
    } catch (error) {
      const detail = error.stderr?.trim() || error.code || error.message;
      throw Error('Защита каталога «' + dir + '». ' + detail);
    }
    return;
  }
  if (fs.existsSync(dir)) return;
  if (process.platform !== 'win32') {
    fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    return;
  }
  try {
    const native = fileURLToPath(new URL('../SM-Dispatcher.exe', import.meta.url));
    const packaged = fs.existsSync(native);
    execFileSync(
      packaged
        ? native
        : path.join(
            process.env.SystemRoot,
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          ),
      packaged
        ? ['--private-dir']
        : [
            '-NoProfile',
            '-NonInteractive',
            '-File',
            fileURLToPath(new URL('../win/private-dir.ps1', import.meta.url)),
          ],
      {
        env: { ...process.env, SM_PRIVATE_PATH: dir },
        windowsHide: true,
        timeout: 15000,
        stdio: 'ignore',
      },
    );
  } catch {
    throw Error(
      'Не удалось создать защищённую папку. Выберите локальный диск NTFS и проверьте права.',
    );
  }
  need(fs.statSync(dir).isDirectory(), 'Защищённая папка не создана.');
}
