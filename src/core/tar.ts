// Минимальный tar: упаковать снимок для контейнера и разобрать его ответ.
// Ответ контейнера враждебен, поэтому читаем его только в память и берём лишь обычные файлы.

const pad = (n: number) => Buffer.alloc((512 - (n % 512)) % 512);

function header(name: Buffer, size: number, mode: number, type: string): Buffer {
  const h = Buffer.alloc(512);
  name.copy(h, 0, 0, Math.min(name.length, 99));
  h.write(`${mode.toString(8).padStart(7, '0')}\0`, 100, 'latin1');
  h.write('0000000\x000000000\0', 108, 'latin1');
  h.write(`${size.toString(8).padStart(11, '0')}\x0000000000000\0        ${type}`, 124, 'latin1');
  h.write('ustar  \0', 257, 'latin1');
  const sum = h.reduce((a, b) => a + b, 0);
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return h;
}

export function packTar(files: ReadonlyMap<string, Buffer>): Buffer {
  const out: Buffer[] = [];
  for (const [path, data] of files) {
    const name = Buffer.from(path, 'utf8');
    if (name.length > 99) {
      const size = name.length + 1;
      out.push(header(Buffer.from('././@LongLink'), size, 0o644, 'L'), name, Buffer.alloc(1), pad(size));
    }
    const exec = path.endsWith('.sh') || !path.slice(path.lastIndexOf('/') + 1).includes('.');
    out.push(header(name, data.length, exec ? 0o755 : 0o644, '0'), data, pad(data.length));
  }
  out.push(Buffer.alloc(1024));
  return Buffer.concat(out);
}

export function unpackTar(raw: Buffer, allowed: ReadonlySet<string>): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (let pos = 0; pos + 512 <= raw.length && raw[pos] !== 0; ) {
    const field = raw.subarray(pos, pos + 100);
    const nul = field.indexOf(0);
    const name = field.subarray(0, nul < 0 ? 100 : nul).toString('utf8').replace(/^\.\//, '');
    const size = parseInt(raw.subarray(pos + 124, pos + 135).toString('latin1'), 8);
    if (!Number.isFinite(size) || pos + 512 + size > raw.length) break;
    const regular = raw[pos + 156] === 0x30 || raw[pos + 156] === 0;
    if (regular && allowed.has(name)) files.set(name, raw.subarray(pos + 512, pos + 512 + size));
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
