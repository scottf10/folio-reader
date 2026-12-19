/**
 * Compress speech to Opus (32 kbps, in an Ogg file) with the browser's own encoder (WebCodecs).
 * Gemini's voices send uncompressed audio, about 12 times larger; a 10-hour book is ~140 MB as
 * Opus instead of ~1.7 GB. Anything that can't be encoded or played back is kept as it was.
 */

const BITRATE = 32_000;

let playable: boolean | null = null;
/** Can this browser play Ogg Opus? (Android's web view can; older Safari can't.) */
export function canPlayOpus(): boolean {
  if (playable == null) {
    try {
      playable = !!new Audio().canPlayType('audio/ogg; codecs=opus');
    } catch {
      playable = false;
    }
  }
  return playable;
}

/** Samples of 16-bit mono (or the first channel) PCM from a WAV file, and its sample rate. */
function readWav(buf: ArrayBuffer): { pcm: Int16Array; rate: number } | null {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let rate = 0;
  let channels = 1;
  let bits = 16;
  let o = 12;
  while (o + 8 <= buf.byteLength) {
    const id = tag(o);
    let size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      if (v.getUint16(o + 8, true) !== 1) return null; // only plain PCM
      channels = v.getUint16(o + 10, true);
      rate = v.getUint32(o + 12, true);
      bits = v.getUint16(o + 22, true);
    } else if (id === 'data') {
      if (!rate || bits !== 16) return null;
      // Streamed WAVs can say 0 or 0xFFFFFFFF for the data size.
      if (!size || o + 8 + size > buf.byteLength) size = buf.byteLength - o - 8;
      const all = new Int16Array(buf.slice(o + 8, o + 8 + size - (size % (2 * channels))));
      if (channels === 1) return { pcm: all, rate };
      const mono = new Int16Array(all.length / channels);
      for (let i = 0; i < mono.length; i++) mono[i] = all[i * channels];
      return { pcm: mono, rate };
    }
    o += 8 + size + (size & 1);
  }
  return null;
}

/** Compress a WAV of speech to Ogg Opus. Returns the original if it can't. */
export async function compressSpeech(audio: Blob): Promise<Blob> {
  if (!/wav/i.test(audio.type) || typeof AudioEncoder === 'undefined' || !canPlayOpus()) return audio;
  try {
    const wav = readWav(await audio.arrayBuffer());
    if (!wav || wav.pcm.length < 480) return audio;
    // Opus takes 8, 12, 16, 24 or 48 kHz; Gemini sends 24 kHz.
    if (![8000, 12000, 16000, 24000, 48000].includes(wav.rate)) return audio;
    const config: AudioEncoderConfig = { codec: 'opus', sampleRate: wav.rate, numberOfChannels: 1, bitrate: BITRATE };
    if (!(await AudioEncoder.isConfigSupported(config)).supported) return audio;

    const packets: { data: Uint8Array; samples48: number }[] = [];
    let head: Uint8Array | null = null;
    let failure: unknown = null;
    const enc = new AudioEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        packets.push({ data, samples48: Math.round(((chunk.duration ?? 20_000) * 48_000) / 1e6) });
        const d = meta?.decoderConfig?.description;
        if (d && !head) head = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d as ArrayBuffer);
      },
      error: (e) => (failure = e),
    });
    enc.configure(config);
    const step = wav.rate; // feed a second at a time
    for (let i = 0; i < wav.pcm.length; i += step) {
      const part = wav.pcm.subarray(i, Math.min(wav.pcm.length, i + step));
      const frame = new AudioData({
        format: 's16',
        sampleRate: wav.rate,
        numberOfFrames: part.length,
        numberOfChannels: 1,
        timestamp: Math.round((i / wav.rate) * 1e6),
        data: part.slice(),
      });
      enc.encode(frame);
      frame.close();
    }
    await enc.flush();
    enc.close();
    if (failure || !packets.length) return audio;
    const preSkip = head && readOpusHead(head) != null ? readOpusHead(head)! : 312;
    const samples48 = Math.round((wav.pcm.length * 48_000) / wav.rate);
    return new Blob([oggOpus(packets, wav.rate, preSkip, samples48) as BlobPart], { type: 'audio/ogg; codecs=opus' });
  } catch {
    return audio;
  }
}

/** The pre-skip (encoder delay) from an OpusHead, if that's what the encoder handed back. */
function readOpusHead(h: Uint8Array): number | null {
  if (h.length < 19 || String.fromCharCode(...h.subarray(0, 8)) !== 'OpusHead') return null;
  return h[10] | (h[11] << 8);
}

// ---------- Ogg container (RFC 3533, RFC 7845) ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();
function crc32(data: Uint8Array): number {
  let c = 0;
  for (const b of data) c = ((c << 8) ^ CRC[((c >>> 24) ^ b) & 0xff]) >>> 0;
  return c >>> 0;
}

function page(packets: Uint8Array[], granule: number, serial: number, seq: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  const bodyLen = packets.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + bodyLen);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  out[4] = 0;
  out[5] = flags;
  v.setUint32(6, granule % 0x100000000, true);
  v.setUint32(10, Math.floor(granule / 0x100000000), true);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let o = 27 + lacing.length;
  for (const p of packets) {
    out.set(p, o);
    o += p.length;
  }
  v.setUint32(22, crc32(out), true);
  return out;
}

function oggOpus(packets: { data: Uint8Array; samples48: number }[], inputRate: number, preSkip: number, samples48: number): Uint8Array {
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const head = new Uint8Array(19);
  const hv = new DataView(head.buffer);
  head.set([...'OpusHead'].map((c) => c.charCodeAt(0)));
  head[8] = 1; // version
  head[9] = 1; // mono
  hv.setUint16(10, preSkip, true);
  hv.setUint32(12, inputRate, true);
  hv.setInt16(16, 0, true); // gain
  head[18] = 0; // channel mapping family
  const vendor = new TextEncoder().encode('Folio');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set([...'OpusTags'].map((c) => c.charCodeAt(0)));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  const pages: Uint8Array[] = [page([head], 0, serial, 0, 0x02), page([tags], 0, serial, 1, 0)];
  // About a second of audio per page (and never more than 255 lacing values).
  let granule = 0;
  const end = preSkip + samples48;
  for (let i = 0, seq = 2; i < packets.length; seq++) {
    const group: Uint8Array[] = [];
    let lacing = 0;
    while (i < packets.length && group.length < 50) {
      const need = Math.floor(packets[i].data.length / 255) + 1;
      if (lacing + need > 255) break;
      lacing += need;
      granule += packets[i].samples48;
      group.push(packets[i++].data);
    }
    const last = i >= packets.length;
    // The last page's position trims the encoder's padding off the end.
    pages.push(page(group, last ? Math.min(granule, end) : granule, serial, seq, last ? 0x04 : 0));
  }
  const total = pages.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of pages) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
