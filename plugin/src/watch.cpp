#include "watch.h"

#include <windows.h>
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <iterator>
#include <mutex>
#include <utility>

namespace watch {
namespace {
static_assert(parse("./data/music/1660_mayhem_x/1660_mayhem_x_pre.s3v").game_id == 1660);
static_assert(parse("data\\music\\1660_mayhem_x\\1660_mayhem_x_pre_4i.s3v").slot == 4);
static_assert(parse("1660_mayhem_x_5m.vox").slot == 5 && parse("1660_mayhem_x_5m.vox").chart);
static_assert(parse("1660_mayhem_x.s3v").game_id == 0 && parse("1660_lost_preserved.s3v").game_id == 0);
static_assert(parse("jk_1660_5_b.png").game_id == 0 && parse("").game_id == 0 && parse("12345678.vox").game_id == 0);

using OpenA = decltype(&CreateFileA);
using OpenW = decltype(&CreateFileW);

/** Um lugar na tabela de funções importadas de um módulo do jogo. */
struct Link { void** at; void* before; void* mine; };
Link links[8]{};
int count = 0;
std::atomic<OpenA> next_a = nullptr;
std::atomic<OpenW> next_w = nullptr;

std::mutex lock;
std::vector<Seen> queue;

/** Corre dentro das threads do jogo: tem de ser rápido, e nunca pode falhar nem mudar o erro do Windows. */
void note(std::string_view path, HANDLE result) noexcept {
    if (result == INVALID_HANDLE_VALUE) return;
    const Seen seen = parse(path);
    if (!seen.game_id) return;
    const DWORD error = GetLastError();
    try {
        std::lock_guard hold(lock);
        if (queue.size() < 64) queue.push_back(seen);
    } catch (...) {}
    SetLastError(error);
}

HANDLE WINAPI open_a(LPCSTR name, DWORD access, DWORD share, LPSECURITY_ATTRIBUTES security, DWORD how, DWORD flags, HANDLE model) {
    const HANDLE out = next_a.load()(name, access, share, security, how, flags, model);
    if (name) note(name, out);
    return out;
}
HANDLE WINAPI open_w(LPCWSTR name, DWORD access, DWORD share, LPSECURITY_ATTRIBUTES security, DWORD how, DWORD flags, HANDLE model) {
    const HANDLE out = next_w.load()(name, access, share, security, how, flags, model);
    if (name) {
        // Os nomes que interessam só têm letras simples; basta o fim do caminho.
        const size_t size = wcsnlen(name, 1024), from = size > 200 ? size - 200 : 0;
        char tail[201];
        size_t n = 0;
        for (size_t i = from; i < size; i++) tail[n++] = name[i] < 128 ? static_cast<char>(name[i]) : '?';
        note({tail, n}, out);
    }
    return out;
}

void link(void** at, void* mine) {
    for (int i = 0; i < count; i++) if (links[i].at == at) return;
    if (count == static_cast<int>(std::size(links)) || *at == mine) return;
    DWORD old = 0;
    if (!VirtualProtect(at, sizeof(void*), PAGE_READWRITE, &old)) return;
    links[count++] = {at, *at, mine};
    InterlockedExchangePointer(at, mine);
    VirtualProtect(at, sizeof(void*), old, &old);
}

void patch(HMODULE module) {
    if (!module) return;
    auto* base = reinterpret_cast<unsigned char*>(module);
    const auto* dos = reinterpret_cast<IMAGE_DOS_HEADER*>(base);
    const auto* nt = reinterpret_cast<IMAGE_NT_HEADERS*>(base + dos->e_lfanew);
    if (dos->e_magic != IMAGE_DOS_SIGNATURE || nt->Signature != IMAGE_NT_SIGNATURE) return;
    const auto& table = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
    if (!table.VirtualAddress) return;
    for (auto* dll = reinterpret_cast<IMAGE_IMPORT_DESCRIPTOR*>(base + table.VirtualAddress); dll->Name; dll++) {
        if (!dll->OriginalFirstThunk) continue;
        auto* name = reinterpret_cast<IMAGE_THUNK_DATA*>(base + dll->OriginalFirstThunk);
        auto* slot = reinterpret_cast<IMAGE_THUNK_DATA*>(base + dll->FirstThunk);
        for (; name->u1.AddressOfData; name++, slot++) {
            if (IMAGE_SNAP_BY_ORDINAL(name->u1.Ordinal)) continue;
            const char* text = reinterpret_cast<IMAGE_IMPORT_BY_NAME*>(base + name->u1.AddressOfData)->Name;
            auto** at = reinterpret_cast<void**>(&slot->u1.Function);
            // Guarda a função que lá estava, que pode já ser a do spice2x, antes de trocar.
            if (!std::strcmp(text, "CreateFileA")) { if (!next_a) next_a = reinterpret_cast<OpenA>(*at); link(at, reinterpret_cast<void*>(open_a)); }
            if (!std::strcmp(text, "CreateFileW")) { if (!next_w) next_w = reinterpret_cast<OpenW>(*at); link(at, reinterpret_cast<void*>(open_w)); }
        }
    }
}
}

int install() {
    for (const auto* name : {L"avs2-core.dll", L"soundvoltex.dll", L"ess.dll"}) patch(GetModuleHandleW(name));
    if (std::getenv("VFCOMPANION_TEST_CODE")) patch(GetModuleHandleW(nullptr));
    return count;
}

void remove() {
    for (int i = 0; i < count; i++) {
        DWORD old = 0;
        if (!VirtualProtect(links[i].at, sizeof(void*), PAGE_READWRITE, &old)) continue;
        // Só repõe se mais ninguém mexeu depois de nós.
        InterlockedCompareExchangePointer(links[i].at, links[i].before, links[i].mine);
        VirtualProtect(links[i].at, sizeof(void*), old, &old);
    }
}

std::vector<Seen> take() {
    std::lock_guard hold(lock);
    return std::exchange(queue, {});
}
}
