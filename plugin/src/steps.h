#pragma once
#include <algorithm>
#include <map>
#include <string>
#include <vector>
#include "book.h"
#include "server.h"

namespace overlay {
/**
 * Linha da sessão para onde saltar: a seguinte (way = 1) ou a anterior (-1) por fazer, a contar de `from`.
 * Dá a volta nas pontas. `from` = -1 começa numa das pontas. Devolve -1 se não houver nenhuma.
 */
inline int beside(const std::vector<server::Row>& rows, int from, int way) {
    const int n = static_cast<int>(rows.size());
    int at = from < 0 || from >= n ? (way > 0 ? -1 : n) : from;
    for (int i = 0; i < n; i++) {
        at = (at + way + n) % n;
        if (at != from && rows[at].kind == 'I' && !rows[at].done && rows[at].game_id) return at;
    }
    return -1;
}

/** Põe o número da música nas linhas que não o trazem, pelo nome e nível do mapa. Se houver dúvida, fica sem ele. */
inline void fill(std::vector<server::Row>& rows, const book::Book& all) {
    if (std::none_of(rows.begin(), rows.end(), [](const server::Row& r) { return r.kind == 'I' && !r.game_id; })) return;
    std::map<std::string, int> ids;
    for (const auto& [id, song] : all) for (const auto& c : song.charts) {
        const auto [at, fresh] = ids.try_emplace(song.title + " [" + c.label + "]", id);
        if (!fresh && at->second != id) at->second = 0;
    }
    for (auto& r : rows) if (r.kind == 'I' && !r.game_id) if (const auto at = ids.find(r.text); at != ids.end()) r.game_id = at->second;
}

/** O objetivo que o jogador escolheu nesse mapa, ou nullptr. */
inline const book::Chart* chosen_goal(const book::Book& goals, int id, const std::string& label) {
    const auto song = goals.find(id);
    if (song == goals.end()) return nullptr;
    for (const auto& c : song->second.charts) if (c.label == label) return &c;
    return nullptr;
}

/** "Nome [MXM 20]" → "MXM 20" */
inline std::string label_of(const server::Row& r) {
    const auto from = r.text.rfind(" [");
    return from == std::string::npos || !r.text.ends_with("]") ? "" : r.text.substr(from + 2, r.text.size() - from - 3);
}

/** Põe na sessão os objetivos escolhidos, mesmo que a app ainda não tenha enviado a lista outra vez. */
inline void apply(std::vector<server::Row>& rows, const book::Book& goals) {
    for (auto& r : rows) {
        if (r.kind != 'I' || !r.game_id) continue;
        const auto* c = chosen_goal(goals, r.game_id, label_of(r));
        if (!c) continue;
        r.goal = c->goal; r.difficulty = c->difficulty; r.gain = c->gain; r.meter = c->meter;
    }
}

/** Número da dificuldade nos ficheiros do jogo: "MXM 20" → 5. As seis especiais são todas o 4. */
inline int slot_of(const std::string& label) {
    const auto name = label.substr(0, label.find(' '));
    return name == "NOV" ? 1 : name == "ADV" ? 2 : name == "EXH" ? 3 : name == "MXM" ? 5 : name == "ULT" ? 6 : 4;
}

/** Marca os mapas jogados depois de `since`. Só diz que foram jogados, e não que o objetivo foi cumprido. */
inline void mark(std::vector<server::Row>& rows, const std::vector<server::Play>& plays, long long since) {
    for (auto& r : rows) {
        if (r.kind != 'I' || r.done || !r.game_id) continue;
        const int slot = slot_of(label_of(r));
        r.done = std::any_of(plays.begin(), plays.end(), [&](const server::Play& p) { return p.at > since && p.game_id == r.game_id && p.slot == slot; });
    }
}

/** Linha da música atual. Uma música pode estar duas vezes na lista: prefere a última escolhida. */
inline int row_of(const std::vector<server::Row>& rows, int chosen, int song) {
    if (!song) return -1;
    if (chosen >= 0 && chosen < static_cast<int>(rows.size()) && rows[chosen].game_id == song) return chosen;
    for (size_t i = 0; i < rows.size(); i++) if (rows[i].game_id == song) return static_cast<int>(i);
    return -1;
}
}
