import { defineConfig } from "vite-plus";

export default defineConfig({
  // Test fixtures are verbatim source documents; never reformat them.
  fmt: { printWidth: 120, ignorePatterns: ["**/fixtures/**"] },
  lint: {
    plugins: ["typescript"],
    options: { typeAware: true, typeCheck: true },
    overrides: [{ files: ["apps/web/**"], plugins: ["react"] }],
  },
});
