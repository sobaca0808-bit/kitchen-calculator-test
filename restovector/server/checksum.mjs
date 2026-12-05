import fs from 'node:fs';
import { createHash } from 'node:crypto';
export function checksum(file) {
  const hash = createHash('sha256'),
    fd = fs.openSync(file, 'r'),
    buf = Buffer.alloc(65536);
  try {
    let n;
    while ((n = fs.readSync(fd, buf)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}
