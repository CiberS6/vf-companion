/** O que versões antigas guardaram com outro nome ("algo-vf:") passa para "vf:". Tem de correr antes de alguém ler. */
export function moveStorage(store: Storage): void {
  try {
    for (const key of Object.keys(store)) {
      const name = /^[a-z]+-vf:(.+)$/.exec(key)?.[1];
      if (!name) continue;
      const value = store.getItem(key);
      store.removeItem(key);
      // Os scores em cache voltam a pedir-se. E o que já foi guardado com o nome novo é mais recente.
      if (value !== null && !name.startsWith("player:") && store.getItem(`vf:${name}`) === null) store.setItem(`vf:${name}`, value);
    }
  } catch { /* modo privado */ }
}
