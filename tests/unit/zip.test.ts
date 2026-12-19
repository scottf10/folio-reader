// The backup file format (src/library/zip.ts): a plain zip that ordinary tools open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { makeZip, readZip } from '../../src/library/zip.ts';

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const big = new Uint8Array(3_000_000).map((_, i) => (i * 7 + (i >> 9)) & 255);
const files = [
  { name: 'folio-backup.json', data: '{"a":1,"é":"ü"}' },
  { name: 'books/Moby Dick – Melville.epub', data: new Blob([big]) },
  { name: 'empty.txt', data: '' },
];

test('round trip: every file comes back byte for byte, names in UTF-8', async () => {
  const z = await readZip(await makeZip(files));
  assert.deepEqual([...z.keys()], files.map((f) => f.name));
  assert.equal(await z.get('folio-backup.json')!.text(), '{"a":1,"é":"ü"}');
  const back = new Uint8Array(await (await z.get('books/Moby Dick – Melville.epub')!.blob()).arrayBuffer());
  assert.equal(back.length, big.length);
  assert.ok(back.every((v, i) => v === big[i]));
  assert.equal(await z.get('empty.txt')!.text(), '');
});

test('ZIP64 (for backups over 4 GB) reads back too', async () => {
  const z = await readZip(await makeZip(files, undefined, true));
  assert.equal(z.get('books/Moby Dick – Melville.epub')!.size, big.length);
  assert.equal(await z.get('folio-backup.json')!.text(), '{"a":1,"é":"ü"}');
});

test('ordinary tools agree it is a valid zip', { skip: !has('unzip') && 'unzip not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'folio-zip-'));
  try {
    for (const force of [false, true]) {
      const path = join(dir, `t${force}.zip`);
      writeFileSync(path, Buffer.from(await (await makeZip(files, undefined, force)).arrayBuffer()));
      const out = execFileSync('unzip', ['-t', path]).toString();
      assert.match(out, /No errors detected/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reads deflated entries, as other zip tools write them', async () => {
  // A one-file zip by hand, with the entry deflated (method 8).
  const name = Buffer.from('a.txt');
  const raw = Buffer.from('hello deflate\n');
  const comp = deflateRawSync(raw);
  const { crc32 } = await import('node:zlib');
  const crc = crc32(raw) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28);
  const cdOffset = local.length + name.length + comp.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(cdOffset, 16);
  const zip = Buffer.concat([local, name, comp, central, name, end]);
  const z = await readZip(new Blob([zip]));
  assert.equal(await z.get('a.txt')!.text(), 'hello deflate\n');
});

test('rejects what is not a zip', async () => {
  await assert.rejects(readZip(new Blob(['not a zip at all'])));
});

