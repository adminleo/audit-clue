import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { "/api": "http://localhost:8787" } },
  // MuPDF (the PDF viewer's and the Datasets worker's PDF engine), docling.rs and ONNX Runtime Web (the Datasets
  // worker's document conversion and OCR) load their WASM next to themselves or from an explicit URL, and MuPDF uses
  // top-level await: keep them out of pre-bundling and build workers as ES modules.
  optimizeDeps: { exclude: ["mupdf", "docling.rs-wasm", "onnxruntime-web"] },
  worker: { format: "es" },
  build: { target: "es2022" },
});
