#pragma once
#include <algorithm>
#include <cstdlib>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>
#include "book.h"

// O que o jogador anotou nos mapas: os escondidos, que não saem no sorteio, e as partes que marcou na chart.
namespace notes {
/** Número da música e "MXM 20". */
using Key = std::pair<int, std::string>;
struct Parts {
    /** Início e fim, de 0 a 1 da música. Vazio se a app não souber o tamanho da chart. */
    std::vector<std::pair<float, float>> spans;
    std::string text;
};
struct Notes { std::set<Key> hidden; std::map<Key, Parts> parts; };

/** A primeira linha é para as apps; as seguintes são "H" (escondido) e "A" (partes marcadas). */
inline Notes parse(const std::string& body) {
    Notes out;
    for (size_t at = body.find('\n'); at != std::string::npos;) {
        const auto from = at + 1;
        at = body.find('\n', from);
        const auto cell = book::cells(body.substr(from, at == std::string::npos ? at : at - from));
        if (cell.size() == 3 && cell[0] == "H") out.hidden.insert({std::atoi(cell[1].c_str()), cell[2]});
        if (cell.size() != 6 || cell[0] != "A") continue;
        Parts parts{{}, cell[5]};
        const float height = std::strtof(cell[3].c_str(), nullptr);
        for (const char* p = cell[4].c_str(); height > 0 && *p;) {
            char* end = nullptr;
            const float a = std::strtof(p, &end);
            if (end == p || *end != '-') break;
            p = end + 1;
            const float b = std::strtof(p, &end);
            if (end == p) break;
            parts.spans.push_back({std::clamp(a / height, 0.0f, 1.0f), std::clamp(b / height, 0.0f, 1.0f)});
            p = *end == ',' ? end + 1 : end;
        }
        out.parts[{std::atoi(cell[1].c_str()), cell[2]}] = std::move(parts);
    }
    return out;
}
}
