import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { CHART_IMAGES_URL, COMPANION_PORT } from "./src/config.ts";
import { autoCharts } from "./scripts/auto-charts.ts";

// O browser só consegue ler os píxeis de uma chart se ela vier deste site: o site das charts não envia CORS.
const proxy = {
  "/chart-img": { target: new URL(CHART_IMAGES_URL ?? "http://localhost").origin, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/chart-img/, "/img") },
  // O plugin do jogo, se estiver aberto neste PC.
  "/companion": { target: `http://127.0.0.1:${COMPANION_PORT}` },
};

export default defineConfig({
  plugins: [react(), autoCharts()],
  server: { proxy },
  preview: { proxy },
  test: { include: ["tests/**/*.test.ts"] },
});
