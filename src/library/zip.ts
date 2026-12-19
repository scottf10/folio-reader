/**
 * Plain ZIP files, written and read without holding their contents in memory, so a backup can
 * hold gigabytes of books and audio. Files are stored as they are (books and audio are already
 * compressed); ZIP64 is used past 4 GB. Any unzip tool opens what this writes, and it reads
 * stored or deflated entries (a backup someone re-zipped).
 */

const enc = new TextEncoder();

// ---------- CRC-32 ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** CRC-32 of a blob, read a piece at a time */
async function crcOf(blob: Blob, onBytes?: (n: number) => void): Promise<number> {
  let crc = 0;
  const CHUNK = 4 * 1024 * 1024;
  for (let at = 0; at < blob.size; at += CHUNK) {
    const part = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    crc = crc32(part, crc);
    onBytes?.(part.length);
  }
  return crc;
}

// ---------- Writing ----------

export interface ZipInput {
  /** Path inside the zip, with / between folders */
  name: string;
  data: Blob | string;
  modified?: Date;
}

const MAX32 = 0xffffffff;

class Bytes {
  private b: number[] = [];
  u16(v: number) {
    this.b.push(v & 0xff, (v >>> 8) & 0xff);
    return this;
  }
  u32(v: number) {
    this.b.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    return this;
  }
  u64(v: number) {
    this.u32(v % 2 ** 32);
    return this.u32(Math.floor(v / 2 ** 32));
  }
  raw(a: Uint8Array) {
    for (const x of a) this.b.push(x);
    return this;
  }
  get bytes() {
    return new Uint8Array(this.b);
  }
}

function dosTime(d: Date) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Put files together into a zip. The result is a Blob made of the original blobs and small
 * headers: nothing is copied, only read once (for its checksum).
 */
export async function makeZip(
  files: ZipInput[],
  onProgress?: (done: number, total: number) => void,
  /** For tests: write the ZIP64 form even for small files */
  forceZip64 = false,
): Promise<Blob> {
  const items = files.map((f) => ({ ...f, blob: typeof f.data === 'string' ? new Blob([f.data], { type: 'text/plain' }) : f.data }));
  const total = items.reduce((s, f) => s + f.blob.size, 0);
  let done = 0;
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of items) {
    const name = enc.encode(f.name);
    const crc = await crcOf(f.blob, (n) => onProgress?.((done += n), total));
    const size = f.blob.size;
    const big = forceZip64 || size >= MAX32 || offset >= MAX32;
    const { time, date } = dosTime(f.modified ?? new Date());
    const version = big ? 45 : 20;
    // Local header
    const local = new Bytes()
      .u32(0x04034b50)
      .u16(version)
      .u16(0x0800) // names are UTF-8
      .u16(0) // stored
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(big ? MAX32 : size)
      .u32(big ? MAX32 : size)
      .u16(name.length)
      .u16(big ? 20 : 0)
      .raw(name);
    if (big) local.u16(0x0001).u16(16).u64(size).u64(size);
    const head = local.bytes;
    parts.push(head as BlobPart, f.blob);
    // Its entry in the central directory
    const c = new Bytes()
      .u32(0x02014b50)
      .u16(version)
      .u16(version)
      .u16(0x0800)
      .u16(0)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(big ? MAX32 : size)
      .u32(big ? MAX32 : size)
      .u16(name.length)
      .u16(big ? 28 : 0)
      .u16(0)
      .u16(0)
      .u16(0)
      .u32(0)
      .u32(big ? MAX32 : offset)
      .raw(name);
    if (big) c.u16(0x0001).u16(24).u64(size).u64(size).u64(offset);
    central.push(c.bytes);
    offset += head.length + size;
  }
  const cdOffset = offset;
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  parts.push(...(central as BlobPart[]));
  const zip64 = forceZip64 || cdOffset >= MAX32 || cdSize >= MAX32 || items.length >= 0xffff;
  if (zip64) {
    const eocd64At = cdOffset + cdSize;
    parts.push(
      new Bytes()
        .u32(0x06064b50)
        .u64(44)
        .u16(45)
        .u16(45)
        .u32(0)
        .u32(0)
        .u64(items.length)
        .u64(items.length)
        .u64(cdSize)
        .u64(cdOffset).bytes as BlobPart,
      new Bytes().u32(0x07064b50).u32(0).u64(eocd64At).u32(1).bytes as BlobPart,
    );
  }
  parts.push(
    new Bytes()
      .u32(0x06054b50)
      .u16(0)
      .u16(0)
      .u16(zip64 ? 0xffff : items.length)
      .u16(zip64 ? 0xffff : items.length)
      .u32(zip64 ? MAX32 : cdSize)
      .u32(zip64 ? MAX32 : cdOffset)
      .u16(0).bytes as BlobPart,
  );
  return new Blob(parts, { type: 'application/zip' });
}

// ---------- Reading ----------

export interface ZipEntry {
  name: string;
  size: number;
  /** The file's contents (read only when asked for) */
  blob(): Promise<Blob>;
  text(): Promise<string>;
}

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);
const u64 = (v: DataView, o: number) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 2 ** 32;

export class ZipError extends Error {}

/** The files in a zip, by name. Only the directory is read now; each file when asked for. */
export async function readZip(file: Blob): Promise<Map<string, ZipEntry>> {
  const tailLen = Math.min(file.size, 22 + 0xffff + 20);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let e = -1;
  for (let i = tailLen - 22; i >= 0; i--)
    if (u32(tail, i) === 0x06054b50) {
      e = i;
      break;
    }
  if (e < 0) throw new ZipError('This isn’t a zip file.');
  let count = u16(tail, e + 10);
  let cdSize = u32(tail, e + 12);
  let cdOffset = u32(tail, e + 16);
  // ZIP64: the locator sits just before the end record.
  if (e >= 20 && u32(tail, e - 20) === 0x07064b50) {
    const at = u64(tail, e - 20 + 8);
    const rec = new DataView(await file.slice(at, at + 56).arrayBuffer());
    if (u32(rec, 0) === 0x06064b50) {
      count = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
    }
  }
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = new Map<string, ZipEntry>();
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) throw new ZipError('The zip file is damaged.');
    const method = u16(cd, p + 10);
    let comp = u32(cd, p + 20);
    let size = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let local = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // ZIP64 sizes and offset, for the fields that overflowed
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = u16(cd, x);
      const len = u16(cd, x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === MAX32) (size = u64(cd, q)), (q += 8);
        if (comp === MAX32) (comp = u64(cd, q)), (q += 8);
        if (local === MAX32) local = u64(cd, q);
      }
      x += 4 + len;
    }
    p = xEnd + commentLen;
    if (name.endsWith('/')) continue;
    const at = local;
    const compSize = comp;
    const data = async (): Promise<Blob> => {
      const h = new DataView(await file.slice(at, at + 30).arrayBuffer());
      if (u32(h, 0) !== 0x04034b50) throw new ZipError('The zip file is damaged.');
      const start = at + 30 + u16(h, 26) + u16(h, 28);
      const raw = file.slice(start, start + compSize);
      if (method === 0) return raw;
      if (method === 8 && typeof DecompressionStream !== 'undefined')
        return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      throw new ZipError(`“${name}” is compressed in a way Folio can’t read.`);
    };
    out.set(name, { name, size, blob: data, text: async () => (await data()).text() });
  }
  return out;
}
