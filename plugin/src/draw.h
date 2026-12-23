#pragma once
#include <cmath>
#include <set>
#include <vector>
#include "goal.h"
#include "notes.h"
#include "steps.h"

// Mapa ao calhas na janela: de todos, dos recomendados, ou dos níveis e dificuldades escolhidos. O mesmo que src/lib/random.ts.
namespace overlay {
enum class From { any, recommended, choose };
inline constexpr const char* NAMES[] = {"NOV", "ADV", "EXH", "MXM", "INF", "GRV", "HVN", "VVD", "XCD", "NBL", "ULT"};
/** Em décimas: 185 é o 18.5. `whole`: o nível inteiro. */
struct Level { int tenths = 0; bool whole = false; bool operator==(const Level&) const = default; };
/** Uma lista vazia aceita todos. */
struct Pool { From from = From::any; std::vector<Level> levels; std::vector<std::string> names; };
/** Junta à lista, ou tira se já lá estiver. */
template <class T> void toggle(std::vector<T>& list, const T& item) { if (!std::erase(list, item)) list.push_back(item); }
struct Drawn { int game_id = 0; std::string label; bool operator==(const Drawn&) const = default; };

/** "2\t180w,185\tMXM,EXH": de onde sai, os níveis (w = nível inteiro) e as dificuldades. */
inline std::string pool_text(const Pool& pool) {
    std::string levels, names;
    for (const auto& l : pool.levels) levels += (levels.empty() ? "" : ",") + std::to_string(l.tenths) + (l.whole ? "w" : "");
    for (const auto& n : pool.names) names += (names.empty() ? "" : ",") + n;
    return std::to_string(static_cast<int>(pool.from)) + "\t" + levels + "\t" + names;
}
inline Pool read_pool(const std::string& text) {
    Pool out;
    const auto cell = book::cells(text);
    if (cell.size() != 3) return out;
    if (const int from = std::atoi(cell[0].c_str()); from == 1 || from == 2) out.from = static_cast<From>(from);
    const auto each = [](const std::string& list, auto use) {
        for (size_t at = 0; at < list.size();) { const auto end = std::min(list.find(',', at), list.size()); use(list.substr(at, end - at)); at = end + 1; }
    };
    each(cell[1], [&](const std::string& s) { if (const int tenths = std::atoi(s.c_str()); tenths > 0 && tenths < 300) out.levels.push_back({tenths, s.ends_with("w")}); });
    each(cell[2], [&](const std::string& s) { if (std::find(std::begin(NAMES), std::end(NAMES), s) != std::end(NAMES)) out.names.push_back(s); });
    return out;
}

inline int tenths_of(const std::string& label) { return static_cast<int>(std::lround(goal::level_of(label) * 10)); }

/** Os limites da app: 15% de hipótese num mapa já jogado e 5% num novo (ou com o recorde de uma desistência). */
inline constexpr double HARDEST = 7.1, HARDEST_NEW = 8.3;
inline bool recommended(const book::Chart& c) {
    const bool fresh = goal::read(c.record).score < 8'000'000;
    return c.meter && !c.gain.empty() && !c.difficulty.empty() && !c.difficulty.ends_with("+") && std::strtod(c.difficulty.c_str(), nullptr) <= (fresh ? HARDEST_NEW : HARDEST);
}

inline std::vector<Drawn> pool_of(const book::Book& all, const std::set<notes::Key>& hidden, const Pool& pool) {
    std::vector<Drawn> out;
    for (const auto& [id, song] : all) for (const auto& c : song.charts) {
        if (pool.from == From::recommended && !recommended(c)) continue;
        if (pool.from == From::choose) {
            const int level = tenths_of(c.label);
            const auto fits = [&](const Level& l) { return l.whole ? level / 10 == l.tenths / 10 : level == l.tenths; };
            if (!pool.levels.empty() && std::none_of(pool.levels.begin(), pool.levels.end(), fits)) continue;
            if (!pool.names.empty() && std::find(pool.names.begin(), pool.names.end(), c.label.substr(0, c.label.find(' '))) == pool.names.end()) continue;
        }
        if (!hidden.contains({id, c.label})) out.push_back({id, c.label});
    }
    return out;
}

/** Do mais alto para o mais baixo; os subníveis só onde há mais do que um. */
inline std::vector<Level> levels_of(const book::Book& all) {
    std::set<int, std::greater<>> seen;
    for (const auto& [id, song] : all) for (const auto& c : song.charts) if (const int level = tenths_of(c.label)) seen.insert(level);
    std::vector<Level> out;
    for (auto at = seen.begin(); at != seen.end();) {
        const auto first = at;
        while (at != seen.end() && *at / 10 == *first / 10) ++at;
        out.push_back({*first / 10 * 10, true});
        if (std::distance(first, at) > 1) for (auto i = first; i != at; ++i) out.push_back({*i, false});
    }
    return out;
}
}
