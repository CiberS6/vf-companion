import react from "@vitejs/plugin-react";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "vite";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { CHART_IMAGES_URL, COMPANION_PORT } from "./src/config.ts";
import { autoCharts } from "./scripts/auto-charts.ts";

// O browser só consegue ler os píxeis de uma chart se ela vier deste site: o site das charts não envia CORS.
const proxy = {
  "/chart-img": { target: new URL(CHART_IMAGES_URL ?? "http://localhost").origin, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/chart-img/, "/img") },
  // O plugin do jogo, se estiver aberto neste PC.
  "/companion": { target: `http://127.0.0.1:${COMPANION_PORT}` },
};

/** O manifesto é copiado tal como está: põe-lhe o nome da app. */
function manifestName(): Plugin {
  let file = "";
  let name = "";
  return {
    name: "manifest-name",
    apply: "build",
    configResolved(c) { file = resolve(c.root, c.build.outDir, "manifest.webmanifest"); name = loadEnv(c.mode, c.root).VITE_APP_NAME!; },
    closeBundle() { writeFileSync(file, `${JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), name, short_name: name }, null, 2)}\n`); },
  };
}

export default defineConfig({
  plugins: [react(), autoCharts(), manifestName()],
  server: { proxy },
  preview: { proxy },
  test: { include: ["tests/**/*.test.ts"] },
});
