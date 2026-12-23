import { expect, it } from "vitest";
import { moveStorage } from "../src/lib/moveStorage.ts";

it("passa o que estava guardado com o nome antigo, sem estragar o novo", () => {
  const store = { "old-vf:lang": "pt", "old-vf:marks": "a", "vf:marks": "b", "old-vf:player:2:x": "{}", other: "1" } as Record<string, string>;
  const fake = Object.create({
    getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; },
  }) as Storage;
  moveStorage(new Proxy(fake, { ownKeys: () => Object.keys(store), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
  expect(store).toEqual({ "vf:lang": "pt", "vf:marks": "b", other: "1" });
});
