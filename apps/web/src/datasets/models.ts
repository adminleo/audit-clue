/**
 * The models docling's on-device OCR needs, pinned to immutable revisions and checked against their SHA-256 before
 * use. They download once (about 88 MB) and stay in the browser's Cache Storage; the documents never leave the
 * device. Sources: the CORS mirror docling.rs's own browser demo uses (GitHub release assets send no CORS header),
 * RapidOCR's PP-OCRv3 English recognition model, and PaddleOCR's English dictionary.
 */

export type ModelFile = { label: string; url: string; bytes: number; sha256: string };

const DOCLING_MODELS =
  "https://huggingface.co/pivozavrus/docling-rs-models/resolve/f7f90d4053423ab2d9d29fa1a4b17c7a43728434";

export const OCR_MODELS = {
  layout: {
    label: "layout model",
    url: `${DOCLING_MODELS}/layout_heron_int8.onnx`,
    bytes: 68_543_846,
    sha256: "5c7a4685c838b485069b81847f2c9330f7ffc488aefff7a8ceb7f7968c95e410",
  },
  det: {
    label: "text detector",
    url: `${DOCLING_MODELS}/ocr_det.onnx`,
    bytes: 9_929_594,
    sha256: "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
  },
  rec: {
    label: "text recognition model",
    url: "https://huggingface.co/SWHL/RapidOCR/resolve/1cfba2e90fc938db55889873735088de210cc173/PP-OCRv3/en_PP-OCRv3_rec_infer.onnx",
    bytes: 8_967_018,
    sha256: "ef7abd8bd3629ae57ea2c28b425c1bd258a871b93fd2fe7c433946ade9b5d9ea",
  },
  dict: {
    label: "recognition dictionary",
    url: "https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/ff853c78c97729a6497b0f93968fcfa039c26d8a/ppocr/utils/en_dict.txt",
    bytes: 190,
    sha256: "5662df9d2d03f0e8ca0d3b0649d6acbab904b6a14b3d3521463c71c37c668ce3",
  },
} satisfies Record<string, ModelFile>;

export const OCR_BYTES = Object.values(OCR_MODELS).reduce((n, m) => n + m.bytes, 0);

const CACHE = "audit-clue-ocr-models-v1";

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * One model's bytes: from Cache Storage when it was downloaded before, else downloaded, size- and checksum-checked,
 * then cached. `onBytes` gets each chunk's length (a cached file reports its whole size at once).
 */
export async function loadModel(m: ModelFile, onBytes: (n: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
  const cache = typeof caches === "undefined" ? null : await caches.open(CACHE);
  const hit = await cache?.match(m.url);
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer());
    if (bytes.byteLength === m.bytes) {
      onBytes(bytes.byteLength);
      return bytes;
    }
    await cache?.delete(m.url); // a truncated entry: download again
  }
  const res = await fetch(m.url, { signal });
  if (!res.ok || !res.body) throw new Error(`The ${m.label} could not be downloaded (HTTP ${res.status}).`);
  const bytes = new Uint8Array(m.bytes);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.byteLength > m.bytes) throw new Error(`The ${m.label} is larger than expected; it was not used.`);
    bytes.set(value, got);
    got += value.byteLength;
    onBytes(value.byteLength);
  }
  if (got !== m.bytes) throw new Error(`The ${m.label} download stopped early; it was not used.`);
  if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== m.sha256)
    throw new Error(`The ${m.label} did not match its checksum; it was not used.`);
  await cache?.put(m.url, new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } }));
  return bytes;
}
