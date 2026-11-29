/**
 * A small zip reader over a `Blob`. It reads the file list from the end of the archive and then only the bytes of the
 * entry you ask for (via `blob.slice`), so a large archive is never loaded whole. Supports stored and deflated entries,
 * ZIP64 and UTF-8 names; checks every entry's CRC-32. No DOM APIs: runs in a Web Worker and under Bun.
 */

export type ZipEntry = {
  name: string;
  /** Uncompressed size in bytes. */
  size: number;
  compressedSize: number;
  /** 0 = stored, 8 = deflate; anything else cannot be read. */
  method: number;
  crc32: number;
  /** Offset of the entry's local header in the archive. */
  offset: number;
  encrypted: boolean;
  dir: boolean;
};

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_LOCATOR64 = 0x07064b50;

const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const TWO_32 = 4294967296;

const NOT_A_ZIP = "This file is not a zip archive (no zip directory was found at its end).";
const TRUNCATED = "This zip archive is incomplete: the file ends before its contents do. Download it again.";

const METHOD_NAMES: Record<number, string> = {
  1: "Shrink",
  6: "Implode",
  9: "Deflate64",
  12: "BZip2",
  14: "LZMA",
  93: "Zstandard",
  95: "XZ",
  98: "PPMd",
  99: "AES encryption",
};

const decoder = new TextDecoder("utf-8", { fatal: false });

const u64 = (dv: DataView, at: number): number => {
  const n = dv.getUint32(at, true) + dv.getUint32(at + 4, true) * TWO_32;
  if (!Number.isSafeInteger(n)) throw new Error("This zip archive uses sizes too large to read.");
  return n;
};

const bytesOf = async (blob: Blob, start: number, end: number): Promise<DataView> => {
  const buf = await blob.slice(start, end).arrayBuffer();
  if (buf.byteLength !== end - start) throw new Error(TRUNCATED);
  return new DataView(buf);
};

/** Reads the file list of a zip archive. */
export async function listZip(blob: Blob): Promise<ZipEntry[]> {
  if (blob.size < EOCD_SIZE) throw new Error(NOT_A_ZIP);

  // The End of Central Directory record sits within the last 64 KiB (the comment's maximum) + 22 bytes.
  const tailStart = Math.max(0, blob.size - (MAX_COMMENT + EOCD_SIZE));
  const tail = await bytesOf(blob, tailStart, blob.size);
  let eocd = -1;
  for (let i = tail.byteLength - EOCD_SIZE; i >= 0; i--) {
    if (tail.getUint32(i, true) !== SIG_EOCD) continue;
    if (i + EOCD_SIZE + tail.getUint16(i + 20, true) > tail.byteLength) continue; // the comment would overrun the file
    eocd = i;
    break;
  }
  if (eocd < 0) throw new Error(NOT_A_ZIP);

  let diskNo = tail.getUint16(eocd + 4, true);
  let cdDisk = tail.getUint16(eocd + 6, true);
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);

  const needs64 = count === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX || diskNo === U16_MAX;
  const eocdAt = tailStart + eocd;
  if (needs64 && eocdAt >= 20) {
    const loc = await bytesOf(blob, eocdAt - 20, eocdAt);
    if (loc.getUint32(0, true) === SIG_LOCATOR64) {
      const recAt = u64(loc, 8);
      if (recAt + 56 > blob.size) throw new Error(TRUNCATED);
      const rec = await bytesOf(blob, recAt, recAt + 56);
      if (rec.getUint32(0, true) !== SIG_EOCD64) throw new Error("This zip archive's large-file directory is damaged.");
      diskNo = rec.getUint32(16, true);
      cdDisk = rec.getUint32(20, true);
      count = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
    }
  }

  if (diskNo !== 0 || cdDisk !== 0)
    throw new Error("This zip archive is split over several files, which cannot be read.");
  if (cdOffset + cdSize > blob.size) throw new Error(TRUNCATED);

  const cd = await bytesOf(blob, cdOffset, cdOffset + cdSize);
  const bytes = new Uint8Array(cd.buffer);
  const entries: ZipEntry[] = [];
  let p = 0;
  while (p < cd.byteLength) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== SIG_CENTRAL) {
      throw new Error("This zip archive's file list is damaged.");
    }
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    const crc = cd.getUint32(p + 16, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let offset = cd.getUint32(p + 42, true);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > cd.byteLength) throw new Error("This zip archive's file list is damaged.");

    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));

    // ZIP64 extra field (0x0001): carries, in this order, only the values whose 32-bit field holds 0xFFFFFFFF.
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.getUint16(x, true);
      const len = cd.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        const qEnd = Math.min(x + 4 + len, xEnd);
        if (size === U32_MAX && q + 8 <= qEnd) {
          size = u64(cd, q);
          q += 8;
        }
        if (compressedSize === U32_MAX && q + 8 <= qEnd) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (offset === U32_MAX && q + 8 <= qEnd) offset = u64(cd, q);
        break;
      }
      x += 4 + len;
    }

    entries.push({
      name,
      size,
      compressedSize,
      method,
      crc32: crc,
      offset,
      encrypted: (flags & 0x41) !== 0 || method === 99,
      dir: name.endsWith("/"),
    });
    p = next;
  }
  if (entries.length < count)
    throw new Error("This zip archive's file list is damaged: some files are missing from it.");
  return entries;
}

/** Reads one entry's bytes, inflating it when needed, and checks its CRC-32. */
export async function readZipEntry(blob: Blob, e: ZipEntry): Promise<Uint8Array> {
  if (e.encrypted) throw new Error(`"${e.name}" is password-protected, so it cannot be read.`);
  if (e.method !== 0 && e.method !== 8) {
    const label = METHOD_NAMES[e.method];
    throw new Error(
      `"${e.name}" is compressed with method ${e.method}${label ? ` (${label})` : ""}, which this reader does not support.`,
    );
  }

  const local = await bytesOf(blob, e.offset, e.offset + 30).catch(() => {
    throw new Error(TRUNCATED);
  });
  if (local.getUint32(0, true) !== SIG_LOCAL)
    throw new Error(`"${e.name}" is damaged: its header is missing from the archive.`);
  const start = e.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
  const end = start + e.compressedSize;
  if (end > blob.size) throw new Error(TRUNCATED);

  let out: Uint8Array;
  if (e.size === 0) {
    out = new Uint8Array(0);
  } else if (e.method === 0) {
    out = new Uint8Array(await blob.slice(start, end).arrayBuffer());
  } else {
    out = await inflate(new Uint8Array(await blob.slice(start, end).arrayBuffer()), e);
  }

  if (out.byteLength !== e.size)
    throw new Error(
      `"${e.name}" is damaged: it unpacks to ${out.byteLength} bytes, not the ${e.size} the archive lists.`,
    );
  if (crc32(out) !== e.crc32) throw new Error(`"${e.name}" is damaged: its checksum does not match.`);
  return out;
}

async function inflate(compressed: Uint8Array<ArrayBuffer>, e: ZipEntry): Promise<Uint8Array> {
  // The compressed bytes are fed from memory: they are about to be held anyway, and a plain stream is the most portable.
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(compressed);
      controller.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > e.size)
        throw new Error(`"${e.name}" is damaged: it unpacks to more than the ${e.size} bytes the archive lists.`);
      parts.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    if (err instanceof Error && err.message.startsWith(`"${e.name}"`)) throw err;
    throw new Error(`"${e.name}" is damaged: its compressed data cannot be unpacked.`, { cause: err });
  }
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (the zip/gzip polynomial) of `bytes`, as an unsigned 32-bit number. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
