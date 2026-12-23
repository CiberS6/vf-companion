#pragma once
#include <string>
#include <string_view>
#include <vector>

// Descobre em que música o jogador está pelos ficheiros que o jogo abre. Põe-se à frente da função do Windows que
// abre ficheiros, anota o nome e deixa passar. Não lê nem muda os dados do jogo. A pré-escuta (..._pre.s3v) diz a música; a chart (..._5m.vox) diz também a dificuldade.
namespace watch {
struct Seen {
    int game_id = 0;
    /** 1 a 6, como no nome do ficheiro (4 = INF, GRV, HVN, VVD, XCD ou NBL); 0 se não se sabe. */
    int slot = 0;
    bool chart = false;
};
/** game_id fica a 0 se o ficheiro não disser nada sobre uma música. */
constexpr Seen parse(std::string_view path) {
    const auto digit = [](char c) { return c >= '0' && c <= '9'; };
    const auto cut = path.find_last_of("/\\");
    const auto name = cut == std::string_view::npos ? path : path.substr(cut + 1);
    if (name.size() < 10 || name[4] != '_') return {};
    Seen out;
    for (int i = 0; i < 4; i++) {
        if (!digit(name[i])) return {};
        out.game_id = out.game_id * 10 + (name[i] - '0');
    }
    const auto slot = [&](std::string_view tail) { return tail.size() == 3 && tail[0] == '_' && tail[1] >= '1' && tail[1] <= '6' ? tail[1] - '0' : 0; };
    if (name.ends_with(".vox")) {
        out.slot = slot(name.substr(0, name.size() - 4).substr(name.size() - 7));
        out.chart = true;
        return out.slot ? out : Seen{};
    }
    if (!name.ends_with(".s3v")) return {};
    const auto stem = name.substr(0, name.size() - 4);
    if (stem.ends_with("_pre")) return out;
    if (stem.size() > 7 && stem.substr(0, stem.size() - 3).ends_with("_pre")) {
        out.slot = slot(stem.substr(stem.size() - 3));
        return out.slot ? out : Seen{};
    }
    return {};
}

/** Pode chamar-se mais do que uma vez: só liga o que ainda não estiver ligado. Devolve quantas ligações há. */
int install();
void remove();
/** O que o jogo abriu desde a última chamada, por ordem. */
std::vector<Seen> take();
}
