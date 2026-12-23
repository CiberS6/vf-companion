// Confirma o salto direto numa página a fingir e, com o caminho do módulo do jogo, que os lugares se encontram nele.
// O módulo é só lido: nenhum código do jogo corre. uso: jump.exe [módulo do jogo]
#include <windows.h>
#include <chrono>
#include <cstdio>
#include <cstring>
#include "../src/jump.h"

static unsigned char page[64];
static void* pages[4]{nullptr, nullptr, page, nullptr};
static uintptr_t owner() { return reinterpret_cast<uintptr_t>(pages); }
static int updated = 0;
/** Como no jogo: a página começa cada imagem a limpar o sinal. */
static uintptr_t update(uintptr_t self, uintptr_t, uintptr_t, uintptr_t) { reinterpret_cast<unsigned char*>(self)[24] = 0; updated++; return 5; }
static uintptr_t (*functions[2])(uintptr_t, uintptr_t, uintptr_t, uintptr_t){nullptr, update};
static int bad = 0;
static void check(bool ok, const char* what) { if (!ok) { bad++; std::printf("FALHOU: %s\n", what); } }

int main(int argc, char** argv) {
    static int table;
    const uintptr_t mark = reinterpret_cast<uintptr_t>(&table);
    const auto song = [] { int n; std::memcpy(&n, page + 16, 4); return n; };
    const int old = 7;
    std::memcpy(page, &mark, 8);
    std::memcpy(page + 16, &old, 4);
    check(!jump::hold(1660), "sem conhecer o jogo nao mexe");
    jump::use({true, mark, reinterpret_cast<uintptr_t>(owner), 16, 32, 16, reinterpret_cast<uintptr_t>(&functions[1]), 8});
    const auto frame = [] { return functions[1](reinterpret_cast<uintptr_t>(page) + 8, 0, 0, 0); };
    check(frame() == 5 && updated == 1 && page[32] == 0 && song() == 7, "sem pedido nao mexe");
    check(jump::hold(1660) && page[32] == 0, "a pagina esta viva: espera por ela");
    check(jump::hold(1660) && song() == 1660 && page[32] == 1, "pedir");
    page[32] = 0;
    check(jump::hold(1660) && page[32] == 1, "pagina parada");
    frame();
    check(page[32] == 1 && song() == 1660, "depois de a pagina se atualizar");
    jump::clear();
    frame();
    check(song() == 7 && page[32] == 0, "deixar como estava");
    page[0] ^= 1;
    check(!jump::hold(1660) && song() == 7 && page[32] == 0, "outro objeto: nao escreve");
    pages[2] = nullptr;
    check(!jump::hold(1660), "sem pagina");
    jump::remove();
    check(functions[1] == update, "desligar");
    if (argc > 1) {
        const auto* base = reinterpret_cast<const unsigned char*>(LoadLibraryExA(argv[1], nullptr, DONT_RESOLVE_DLL_REFERENCES));
        if (!base) { std::printf("nao abriu o modulo (%lu)\n", GetLastError()); return 1; }
        const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS*>(base + reinterpret_cast<const IMAGE_DOS_HEADER*>(base)->e_lfanew);
        const auto from = std::chrono::steady_clock::now();
        const auto l = jump::find(base, nt->OptionalHeader.SizeOfImage);
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - from).count();
        const auto b = reinterpret_cast<uintptr_t>(base);
        std::printf("modulo: ok %d, tabela %llx, dono %llx, pagina %x, sinal %x, musica %x (%lld ms)\n", l.ok, l.table - b, l.owner - b, l.page, l.flag, l.song, static_cast<long long>(ms));
        check(l.ok, "encontrar os lugares");
    }
    std::puts(bad ? "salto: FALHOU" : "salto: certo");
    return bad ? 1 : 0;
}
