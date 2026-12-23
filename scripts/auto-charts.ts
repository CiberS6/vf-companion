/** Enquanto o site está a correr neste computador, mantém public/charts.json em dia sem ninguém pedir. */
import { spawn } from "node:child_process";
import { copyFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";
import { CHARTS_MAX_AGE_MS } from "../src/config.ts";
import type { ChartsFile } from "../src/lib/types.ts";

const FILE = "public/charts.json";
const HOUR = 60 * 60 * 1000;

export function isStale(generatedAt: string | null, now: number): boolean {
  const at = generatedAt === null ? NaN : Date.parse(generatedAt);
  return !(now - at < CHARTS_MAX_AGE_MS);
}

async function generatedAt(root: string): Promise<string | null> {
  try { return (JSON.parse(await readFile(join(root, FILE), "utf8")) as ChartsFile).generatedAt; } catch { return null; }
}

function start(root: string, log: (message: string) => void): () => void {
  let running = false;
  const check = async () => {
    if (running || !isStale(await generatedAt(root), Date.now())) return;
    running = true;
    log("The chart list is over a day old. Updating…");
    const tsx = join(dirname(createRequire(import.meta.url).resolve("tsx/package.json")), "dist/cli.mjs");
    const child = spawn(process.execPath, [tsx, "scripts/build-charts.ts"], { cwd: root, windowsHide: true });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data: Buffer) => log(data.toString("utf8").trimEnd()));
    child.on("error", (error) => { running = false; log(`Could not update the charts: ${error.message}`); });
    child.on("close", (code) => {
      running = false;
      if (code) log("The update failed. Keeping the previous list and trying again in an hour.");
      else if (existsSync(join(root, "dist"))) void copyFile(join(root, FILE), join(root, "dist/charts.json"));
    });
  };
  void check();
  const timer = setInterval(() => void check(), HOUR);
  timer.unref();
  return () => clearInterval(timer);
}

export function autoCharts(): Plugin {
  return {
    name: "auto-charts",
    configureServer(server) {
      if (process.env.VITEST) return;
      const stop = start(server.config.root, (m) => server.config.logger.info(m, { timestamp: true }));
      server.httpServer?.once("close", stop);
    },
    configurePreviewServer(server) {
      const stop = start(server.config.root, (m) => server.config.logger.info(m, { timestamp: true }));
      server.httpServer.once("close", stop);
    },
  };
}
