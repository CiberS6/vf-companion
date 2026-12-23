#include "jump.h"

#include <windows.h>
#include <algorithm>
#include <atomic>
#include <cstring>
#include <string_view>
#include <utility>

namespace jump {
namespace {
constexpr std::string_view NAME{".?AVCSubmoniMusicSearchPage@Submoni@@\0", 38};

Layout known;
/** Página onde se escreveu, e o que lá estava. */
uintptr_t held = 0;
int before = 0;

using Update = uintptr_t (*)(uintptr_t, uintptr_t, uintptr_t, uintptr_t);
Update original = nullptr;
/** Música pedida, ou 0. Lida na thread do jogo. */
std::atomic<int> wanted = 0;
/** Quantas vezes a página se atualizou, e na última vez que se viu. */
std::atomic<unsigned> updates = 0;
unsigned seen = 0;

struct Part { const unsigned char* at = nullptr; size_t size = 0; };
Part section(const unsigned char* base, size_t size, const char* name) {
    const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
    if (size < 0x1000 || dos->e_magic != IMAGE_DOS_SIGNATURE) return {};
    const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS*>(base + dos->e_lfanew);
    const auto* s = IMAGE_FIRST_SECTION(nt);
    for (int i = 0; i < nt->FileHeader.NumberOfSections; i++, s++) {
        if (std::strncmp(reinterpret_cast<const char*>(s->Name), name, 8)) continue;
        if (s->VirtualAddress >= size) return {};
        return {base + s->VirtualAddress, std::min<size_t>(s->Misc.VirtualSize, size - s->VirtualAddress)};
    }
    return {};
}
template <class T> T get(const unsigned char* at) { T out; std::memcpy(&out, at, sizeof(T)); return out; }
template <class T> bool peek(uintptr_t at, T& out) { return ReadProcessMemory(GetCurrentProcess(), reinterpret_cast<void*>(at), &out, sizeof(T), nullptr); }
template <class T> bool poke(uintptr_t at, T value) { return WriteProcessMemory(GetCurrentProcess(), reinterpret_cast<void*>(at), &value, sizeof(T), nullptr); }

/**
 * O jogo limpa o sinal no início desta função e liga-o mais à frente, se alguém tocou num resultado. Por isso
 * escreve-se logo a seguir, como se tivesse sido um toque.
 */
uintptr_t after_update(uintptr_t self, uintptr_t b, uintptr_t c, uintptr_t d) {
    const auto out = original(self, b, c, d);
    updates++;
    if (const int song = wanted) {
        const auto page = self - known.shift;
        poke(page + known.song, song);
        poke<unsigned char>(page + known.flag, 1);
    }
    return out;
}

bool swap(uintptr_t at, uintptr_t from, uintptr_t to) {
    DWORD old = 0;
    if (!VirtualProtect(reinterpret_cast<void*>(at), 8, PAGE_READWRITE, &old)) return false;
    const auto was = InterlockedCompareExchange64(reinterpret_cast<LONG64*>(at), static_cast<LONG64>(to), static_cast<LONG64>(from));
    VirtualProtect(reinterpret_cast<void*>(at), 8, old, &old);
    return static_cast<uintptr_t>(was) == from;
}

/** Uma das tabelas de funções de uma classe, pelo nome que o compilador deixou no módulo. */
uintptr_t table_of(const unsigned char* base, Part data, Part constants, uint32_t shift) {
    const auto at = std::string_view(reinterpret_cast<const char*>(data.at), data.size).find(NAME);
    if (at == std::string_view::npos || at < 16) return 0;
    const auto type = static_cast<uint32_t>(data.at + at - 16 - base);
    for (size_t i = 0; i + 24 <= constants.size; i += 4) {
        const auto* c = constants.at + i;
        // assinatura 1, a que parte do objeto pertence, a classe, e a própria posição.
        if (get<uint32_t>(c + 12) != type || get<uint32_t>(c) != 1 || get<uint32_t>(c + 4) != shift || get<uint32_t>(c + 20) != static_cast<uint32_t>(c - base)) continue;
        const auto mark = reinterpret_cast<uintptr_t>(c);
        for (size_t j = 0; j + 48 <= constants.size; j += 8) if (get<uintptr_t>(constants.at + j) == mark) return reinterpret_cast<uintptr_t>(constants.at + j + 8);
    }
    return 0;
}
}

Layout find(const unsigned char* base, size_t size) {
    Layout out;
    const Part code = section(base, size, ".text"), data = section(base, size, ".data"), constants = section(base, size, ".rdata");
    if (!code.at || !data.at || !constants.at || code.size < 64) return out;
    out.shift = 8;
    out.table = table_of(base, data, constants, 0);
    const auto second = table_of(base, data, constants, out.shift);
    if (!out.table || !second) return out;
    const auto method = [&](uintptr_t table, int n) -> const unsigned char* {
        const auto* at = reinterpret_cast<const unsigned char*>(get<uintptr_t>(reinterpret_cast<const unsigned char*>(table) + n * 8));
        return at >= code.at && at + 256 < code.at + code.size ? at : nullptr;
    };
    // A 3.ª função só devolve o sinal (movzx eax, byte [rcx+N]; ret) e a 4.ª só o número (mov eax, [rcx+N]; ret).
    const auto *flag = method(out.table, 2), *song = method(out.table, 3);
    if (!flag || !song || std::memcmp(flag, "\x0F\xB6\x81", 3) || flag[7] != 0xC3 || std::memcmp(song, "\x8B\x81", 2) || song[6] != 0xC3) return out;
    out.flag = get<uint32_t>(flag + 3);
    out.song = get<uint32_t>(song + 2);
    if (out.flag > 0x10000 || out.song > 0x10000 || out.song % 4) return out;
    // A 2.ª função da outra tabela atualiza a página: reconhece-se por limpar o sinal logo no início.
    const auto* update = method(second, 1);
    bool clears = false;
    for (int i = 0; update && i < 249; i++) clears |= update[i] == 0xC6 && (update[i + 1] & 0xF8) == 0x80 && get<uint32_t>(update + i + 2) == out.flag - out.shift && !update[i + 6];
    if (!clears) return out;
    out.update = second + 8;
    // Quem pergunta: call dono; mov rcx, [rax+N]; mov rax, [rcx]; lea reg, tabela.
    for (size_t i = 0; i + 22 <= code.size; i++) {
        const auto* c = code.at + i;
        if (c[0] != 0xE8 || c[5] != 0x48 || std::memcmp(c + 5, "\x48\x8B\x88", 3) || std::memcmp(c + 12, "\x48\x8B\x01\x48\x8D", 5) || (c[17] & 0xC7) != 0x05) continue;
        if (reinterpret_cast<uintptr_t>(c + 22) + get<int32_t>(c + 18) != out.table) continue;
        const auto owner = reinterpret_cast<uintptr_t>(c + 5) + get<int32_t>(c + 1);
        const auto page = get<uint32_t>(c + 8);
        // Todos os sítios têm de dizer o mesmo.
        if (out.owner && (owner != out.owner || page != out.page)) return out;
        out.owner = owner;
        out.page = page;
    }
    const auto start = reinterpret_cast<uintptr_t>(code.at);
    out.ok = out.owner >= start && out.owner < start + code.size && out.page < 0x10000;
    return out;
}

bool prepare() {
    if (known.ok) return true;
    const auto* base = reinterpret_cast<const unsigned char*>(GetModuleHandleW(L"soundvoltex.dll"));
    if (!base) return false;
    const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS*>(base + reinterpret_cast<const IMAGE_DOS_HEADER*>(base)->e_lfanew);
    use(find(base, nt->OptionalHeader.SizeOfImage));
    return known.ok;
}

bool ready() { return known.ok; }
void use(const Layout& layout) {
    known = layout;
    held = 0;
    if (!known.ok) return;
    original = reinterpret_cast<Update>(*reinterpret_cast<uintptr_t*>(known.update));
    known.ok = swap(known.update, reinterpret_cast<uintptr_t>(original), reinterpret_cast<uintptr_t>(after_update));
}

void remove() {
    clear();
    if (known.ok) swap(known.update, reinterpret_cast<uintptr_t>(after_update), reinterpret_cast<uintptr_t>(original));
    known.ok = false;
}

bool hold(int song) {
    if (!known.ok || song <= 0) return false;
    const auto owner = reinterpret_cast<uintptr_t (*)()>(known.owner)();
    uintptr_t page = 0, table = 0;
    // Só escreve se for mesmo a página de pesquisa.
    if (!owner || !peek(owner + known.page, page) || !page || !peek(page, table) || table != known.table) return false;
    if (held != page) {
        if (!peek(page + known.song, before)) return false;
        held = page;
    }
    wanted = song;
    // Se a página não se estiver a atualizar, também ninguém limpa o sinal: basta escrevê-lo aqui.
    if (const unsigned now = updates; std::exchange(seen, now) != now) return true;
    return poke(page + known.song, song) && poke<unsigned char>(page + known.flag, 1);
}

void clear() {
    wanted = 0;
    if (!held) return;
    uintptr_t table = 0;
    if (peek(held, table) && table == known.table) {
        poke<unsigned char>(held + known.flag, 0);
        poke(held + known.song, before);
    }
    held = 0;
}
}
