/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { rejection } from "./test-util.ts";
import { crc32, listZip, readZipEntry, type ZipEntry } from "./zip.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

async function deflateRaw(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Little-endian byte builder for hand-made zips. */
class Bytes {
  private parts: number[][] = [];
  length = 0;
  u16(n: number) {
    return this.raw([n & 0xff, (n >>> 8) & 0xff]);
  }
  u32(n: number) {
    return this.raw([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
  }
  u64(n: number) {
    return this.u32(n % 2 ** 32).u32(Math.floor(n / 2 ** 32));
  }
  raw(bytes: ArrayLike<number>) {
    this.parts.push(Array.from(bytes));
    this.length += bytes.length;
    return this;
  }
  done(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

type Spec = {
  name: string;
  data?: Uint8Array<ArrayBuffer>;
  method?: number;
  /** Written as the entry's CRC-32 instead of the real one. */
  crc?: number;
  /** General-purpose flag bits besides UTF-8. */
  flags?: number;
  /** Bytes of local-header extra field (the central one is empty), to prove the local length is the one used. */
  localExtra?: number;
};

type Options = { zip64?: boolean; comment?: string };

/** Local headers + data, central directory, end record: the whole archive. */
async function buildZip(specs: Spec[], opts: Options = {}): Promise<Blob> {
  const out = new Bytes();
  const central: { spec: Spec; crc: number; csize: number; size: number; offset: number; nameBytes: Uint8Array }[] = [];

  for (const spec of specs) {
    const data = spec.data ?? new Uint8Array(0);
    const method = spec.method ?? 0;
    const stored = method === 8 ? await deflateRaw(data) : data;
    const nameBytes = enc.encode(spec.name);
    const crc = spec.crc ?? crc32(data);
    const offset = out.length;
    out
      .u32(0x04034b50)
      .u16(20)
      .u16(0x0800 | (spec.flags ?? 0))
      .u16(method)
      .u16(0)
      .u16(0x21)
      .u32(crc)
      .u32(stored.length)
      .u32(data.length)
      .u16(nameBytes.length)
      .u16(spec.localExtra ?? 0)
      .raw(nameBytes)
      .raw(new Uint8Array(spec.localExtra ?? 0).fill(7))
      .raw(stored);
    central.push({ spec, crc, csize: stored.length, size: data.length, offset, nameBytes });
  }

  const cdStart = out.length;
  for (const c of central) {
    const big = opts.zip64 === true;
    out
      .u32(0x02014b50)
      .u16(45)
      .u16(45)
      .u16(0x0800 | (c.spec.flags ?? 0))
      .u16(c.spec.method ?? 0)
      .u16(0)
      .u16(0x21)
      .u32(c.crc)
      .u32(big ? 0xffffffff : c.csize)
      .u32(big ? 0xffffffff : c.size)
      .u16(c.nameBytes.length)
      .u16(big ? 28 : 0)
      .u16(0)
      .u16(0)
      .u16(0)
      .u32(0)
      .u32(big ? 0xffffffff : c.offset)
      .raw(c.nameBytes);
    // ZIP64 extra field: uncompressed size, compressed size, local header offset.
    if (big) out.u16(0x0001).u16(24).u64(c.size).u64(c.csize).u64(c.offset);
  }
  const cdSize = out.length - cdStart;

  const comment = enc.encode(opts.comment ?? "");
  if (opts.zip64) {
    const rec = out.length;
    out
      .u32(0x06064b50)
      .u64(44)
      .u16(45)
      .u16(45)
      .u32(0)
      .u32(0)
      .u64(central.length)
      .u64(central.length)
      .u64(cdSize)
      .u64(cdStart);
    out.u32(0x07064b50).u32(0).u64(rec).u32(1);
    out
      .u32(0x06054b50)
      .u16(0)
      .u16(0)
      .u16(0xffff)
      .u16(0xffff)
      .u32(0xffffffff)
      .u32(0xffffffff)
      .u16(comment.length)
      .raw(comment);
  } else {
    out
      .u32(0x06054b50)
      .u16(0)
      .u16(0)
      .u16(central.length)
      .u16(central.length)
      .u32(cdSize)
      .u32(cdStart)
      .u16(comment.length)
      .raw(comment);
  }
  return new Blob([out.done()]);
}

const text = (s: string) => enc.encode(s);
const csvBody = text("id,name\n" + Array.from({ length: 5000 }, (_, i) => `${i},row number ${i}`).join("\n"));

const sample = async (opts?: Options) =>
  buildZip(
    [
      { name: "hello.txt", data: text("hello zip"), method: 0 },
      { name: "folder/", method: 0 },
      { name: "folder/nested/data.csv", data: csvBody, method: 8 },
      { name: "café-ü.txt", data: text("unicode name"), method: 0 },
      { name: "empty.txt", method: 0 },
    ],
    opts,
  );

async function entryNamed(zip: Blob, name: string): Promise<ZipEntry> {
  const entry = (await listZip(zip)).find((e) => e.name === name);
  if (!entry) throw new Error(`no entry ${name}`);
  return entry;
}

describe("crc32", () => {
  test("matches the standard check value", () => {
    expect(crc32(text("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe("listZip / readZipEntry", () => {
  test("lists every entry with its sizes, method and kind", async () => {
    const zip = await sample();
    const entries = await listZip(zip);
    expect(entries.map((e) => e.name)).toEqual([
      "hello.txt",
      "folder/",
      "folder/nested/data.csv",
      "café-ü.txt",
      "empty.txt",
    ]);
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    expect(byName["hello.txt"]).toMatchObject({ size: 9, compressedSize: 9, method: 0, dir: false, encrypted: false });
    expect(byName["folder/"]).toMatchObject({ size: 0, dir: true });
    expect(byName["folder/nested/data.csv"]).toMatchObject({ size: csvBody.length, method: 8, dir: false });
    expect(byName["folder/nested/data.csv"]!.compressedSize).toBeLessThan(csvBody.length);
    expect(byName["hello.txt"]!.crc32).toBe(crc32(text("hello zip")));
  });

  test("reads stored, deflated, empty and unicode-named entries back exactly", async () => {
    const zip = await sample();
    expect(dec.decode(await readZipEntry(zip, await entryNamed(zip, "hello.txt")))).toBe("hello zip");
    expect(await readZipEntry(zip, await entryNamed(zip, "folder/nested/data.csv"))).toEqual(csvBody);
    expect(dec.decode(await readZipEntry(zip, await entryNamed(zip, "café-ü.txt")))).toBe("unicode name");
    expect((await readZipEntry(zip, await entryNamed(zip, "empty.txt"))).byteLength).toBe(0);
    expect((await readZipEntry(zip, await entryNamed(zip, "folder/"))).byteLength).toBe(0);
  });

  test("finds the data from the local header, whose extra field may differ from the central one", async () => {
    const zip = await buildZip([
      { name: "a.txt", data: text("first"), method: 0, localExtra: 11 },
      { name: "b.txt", data: csvBody, method: 8, localExtra: 5 },
    ]);
    expect(dec.decode(await readZipEntry(zip, await entryNamed(zip, "a.txt")))).toBe("first");
    expect(await readZipEntry(zip, await entryNamed(zip, "b.txt"))).toEqual(csvBody);
  });

  test("inflates an entry larger than one stream chunk", async () => {
    // Pseudo-random bytes, so the deflated entry is large and arrives in several chunks.
    let seed = 12345;
    const big = new Uint8Array(400_000);
    for (let i = 0; i < big.length; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      big[i] = seed >>> 24;
    }
    const zip = await buildZip([{ name: "big.bin", data: big, method: 8 }]);
    const out = await readZipEntry(zip, await entryNamed(zip, "big.bin"));
    expect(out.byteLength).toBe(big.byteLength);
    expect(crc32(out)).toBe(crc32(big));
  });

  test("reads an empty archive and an archive with a long comment", async () => {
    expect(await listZip(await buildZip([]))).toEqual([]);
    const zip = await buildZip([{ name: "x.txt", data: text("x") }], { comment: "c".repeat(5000) });
    expect((await listZip(zip)).map((e) => e.name)).toEqual(["x.txt"]);
  });

  test("supports ZIP64 sizes and offsets", async () => {
    const zip = await sample({ zip64: true });
    const entries = await listZip(zip);
    expect(entries).toHaveLength(5);
    const csv = entries.find((e) => e.name === "folder/nested/data.csv")!;
    expect(csv.size).toBe(csvBody.length);
    expect(await readZipEntry(zip, csv)).toEqual(csvBody);
    expect(dec.decode(await readZipEntry(zip, await entryNamed(zip, "hello.txt")))).toBe("hello zip");
  });

  test("throws when the checksum does not match", async () => {
    const zip = await buildZip([
      { name: "ok.txt", data: text("fine") },
      { name: "bad.txt", data: text("tampered"), crc: 0xdeadbeef },
      { name: "badz.txt", data: csvBody, method: 8, crc: 1 },
    ]);
    expect(dec.decode(await readZipEntry(zip, await entryNamed(zip, "ok.txt")))).toBe("fine");
    expect((await rejection(readZipEntry(zip, await entryNamed(zip, "bad.txt")))).message).toMatch(
      /bad\.txt.*checksum/,
    );
    expect((await rejection(readZipEntry(zip, await entryNamed(zip, "badz.txt")))).message).toMatch(
      /badz\.txt.*checksum/,
    );
  });

  test("throws a plain message for password-protected and unsupported entries", async () => {
    const zip = await buildZip([
      { name: "secret.txt", data: text("shh"), flags: 1 },
      { name: "packed.bz2", data: text("data"), method: 12 },
    ]);
    const secret = await entryNamed(zip, "secret.txt");
    expect(secret.encrypted).toBe(true);
    expect((await rejection(readZipEntry(zip, secret))).message).toMatch(/secret\.txt.*password/);
    expect((await rejection(readZipEntry(zip, await entryNamed(zip, "packed.bz2")))).message).toMatch(
      /method 12 \(BZip2\)/,
    );
  });

  test("throws for a damaged deflate stream", async () => {
    const zip = await buildZip([{ name: "z.txt", data: csvBody, method: 8 }]);
    const e = await entryNamed(zip, "z.txt");
    // Overwrite the start of the compressed data (30-byte header + name) with an invalid block type.
    const bytes = new Uint8Array(await zip.arrayBuffer());
    bytes.fill(0xff, 30 + e.name.length, 30 + e.name.length + 16);
    expect((await rejection(readZipEntry(new Blob([bytes]), e))).message).toMatch(/z\.txt/);
  });

  test("throws for files that are not zips or are cut short", async () => {
    const notZip = await rejection(listZip(new Blob(["this is plainly not a zip archive, only some text"])));
    expect(notZip.message).toMatch(/not a zip archive/);
    expect((await rejection(listZip(new Blob(["tiny"])))).message).toMatch(/not a zip archive/);
    expect((await rejection(listZip(new Blob([])))).message).toMatch(/not a zip archive/);

    const zip = await sample();
    const whole = new Uint8Array(await zip.arrayBuffer());
    // Cut off the end: no directory is left to find.
    const noDirectory = await rejection(listZip(new Blob([whole.subarray(0, whole.length - 30)])));
    expect(noDirectory.message).toMatch(/not a zip archive/);
    // Cut off the start: the directory is found but points past the file's end.
    expect((await rejection(listZip(new Blob([whole.subarray(200)])))).message).toMatch(/incomplete/);
  });
});
