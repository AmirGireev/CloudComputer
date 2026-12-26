// Bundles the window and the host into plain files for the Windows app.
import { resolve } from "node:path";
import { defineConfig } from "vite";

const here = (path: string) => resolve(import.meta.dirname, path);

export default defineConfig({
  root: import.meta.dirname,
  publicDir: here("pictures"),
  ssr: { noExternal: true, external: ["electron", "electron-updater", "koffi", "hyperdht", "@hyperswarm/secret-stream"] },
  build: {
    ssr: true, target: "node24", outDir: here("build"), emptyOutDir: true, minify: false,
    rollupOptions: { input: { main: here("main.ts"), host: here("../host/src/main.ts") }, output: { entryFileNames: "[name].js" } },
  },
});
