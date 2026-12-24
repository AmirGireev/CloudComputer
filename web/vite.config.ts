// Builds the browser part and sends live requests to the host while developing.
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const host = `http://127.0.0.1:${process.env.CLOUDPC_PORT ?? 4700}`;

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "novnc-input": resolve(import.meta.dirname, "../node_modules/@novnc/novnc/core/input") } },
  build: { target: "es2023", outDir: "dist", emptyOutDir: true },
  server: { proxy: { "/api": host, "/host": host, "/live": { target: host, ws: true } } },
});
