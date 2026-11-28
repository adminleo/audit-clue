import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: { printWidth: 120 },
  lint: {
    plugins: ["typescript"],
    options: { typeAware: true, typeCheck: true },
    overrides: [{ files: ["apps/web/**"], plugins: ["react"] }],
  },
});
