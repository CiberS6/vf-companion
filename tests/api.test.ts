import { GAME_ID } from "../src/config.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPbs, loadPlayer, profilePictureUrl, profileUrl, readCachedPlayer } from "../src/lib/api.ts";

const user = { id: 42, username: "A B", customPfpLocation: null };

afterEach(() => vi.unstubAllGlobals());

describe("perfil", () => {
  it("só devolve foto quando o jogador tem uma", () => {
    expect(profilePictureUrl(user)).toBeNull();
    expect(profilePictureUrl({ ...user, customPfpLocation: "abc" }))
      .toBe("https://cdn-kamai.tachi.ac/users/42/pfp-abc");
  });
  it("codifica o nome no link", () => {
    expect(profileUrl(user)).toBe("https://kamai.tachi.ac/u/A%20B");
  });
});

describe("fetchPbs", () => {
  it("codifica o nome e passa o erro da API", async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      new Response(JSON.stringify({ success: false, description: "não existe" }), { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPbs("a/b")).rejects.toMatchObject({ status: 404, message: "não existe" });
    expect(fetchMock.mock.calls[0]?.[0]).toContain(`/users/a%2Fb/games/${GAME_ID}/pbs/all`);
  });
});

describe("loadPlayer", () => {
  const ok = (body: unknown) => new Response(JSON.stringify({ success: true, description: "", body }));
  const fail = (status: number) => new Response(JSON.stringify({ success: false, description: "" }), { status });
  const pbs = {
    pbs: [{ chartID: "C", songID: "S", timeAchieved: 1, scoreData: { score: 1, lamp: "CLEAR", grade: "D", judgements: { critical: 10, near: 2, miss: 0 }, optional: { exScore: 40, maxCombo: 12, gauge: 50 } }, calculatedData: {} }],
    charts: [{ chartID: "C", data: { inGameID: 1 } }], songs: [{ id: "S", title: "T", artist: "A" }],
  };
  const stub = (userRes: () => Response, pbsRes: () => Response) => {
    const mock = vi.fn(async (url: string) => (url.endsWith("/pbs/all") ? pbsRes() : userRes()));
    vi.stubGlobal("fetch", mock);
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", new Proxy({
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    }, { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
    return mock;
  };

  it("guarda os judgements na cache", async () => {
    stub(() => ok({ id: 1, username: "A", customPfpLocation: null }), () => ok(pbs));
    await loadPlayer("A");
    expect(readCachedPlayer("A")?.body.pbs[0]!.scoreData).toMatchObject({ judgements: { critical: 10, near: 2, miss: 0 }, optional: { exScore: 40, maxCombo: 12 } });
  });
  it.each([
    ["user-not-found", () => fail(404), () => fail(404)],
    ["no-game", () => ok(user), () => fail(404)],
    ["no-scores", () => ok(user), () => ok({ pbs: [], charts: [], songs: [] })],
    ["rate-limited", () => fail(429), () => fail(429)],
    ["server", () => ok(user), () => fail(502)],
  ])("explica o erro %s sem repetir pedidos", async (kind, u, p) => {
    const mock = stub(u, p);
    await expect(loadPlayer("x")).rejects.toMatchObject({ kind });
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it("reconhece falta de rede", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    await expect(loadPlayer("x")).rejects.toMatchObject({ kind: "offline" });
  });
  it("usa a cache, sem distinguir maiúsculas, até se pedir para atualizar", async () => {
    const mock = stub(() => ok(user), () => ok(pbs));
    await loadPlayer("Nome");
    await loadPlayer("nome");
    expect(mock).toHaveBeenCalledTimes(2);
    await loadPlayer("nome", true);
    expect(mock).toHaveBeenCalledTimes(4);
  });
});
