#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>

// Contas do objetivo na janela. São as mesmas do site (src/lib/volforce.ts e goal.ts), sem a dificuldade, que só a app sabe.
namespace goal {
inline constexpr int MAX_SCORE = 10'000'000, STEP = 10'000;
inline constexpr int UC = 4, PUC = 5;
inline constexpr std::array LAMPS{"FAILED", "CLEAR", "EXCESSIVE", "MAXXIVE", "UC", "PUC"};
struct Target { int score = 0, lamp = 0; };

/** Lê "9 921 281 CLEAR", com qualquer tipo de espaço. Score 0 se estiver vazio. */
inline Target read(const std::string& text) {
    Target out;
    size_t at = 0;
    for (; at < text.size() && !(text[at] >= 'A' && text[at] <= 'Z'); at++) {
        if (text[at] >= '0' && text[at] <= '9' && out.score <= MAX_SCORE) out.score = out.score * 10 + text[at] - '0';
    }
    for (size_t i = 0; i < LAMPS.size(); i++) if (text.substr(at) == LAMPS[i]) out.lamp = static_cast<int>(i);
    out.score = std::min(out.score, MAX_SCORE);
    return out;
}
inline std::string score_text(int score) {
    auto out = std::to_string(score);
    for (int at = static_cast<int>(out.size()) - 3; at > 0; at -= 3) out.insert(static_cast<size_t>(at), " ");
    return out;
}
inline std::string text(Target t) { return score_text(t.score) + " " + LAMPS[static_cast<size_t>(t.lamp)]; }

/** 10M é sempre PUC, e só 10M é PUC. */
inline Target with_score(Target t, int score) {
    t.score = std::clamp(score, 0, MAX_SCORE);
    if (t.score == MAX_SCORE) t.lamp = PUC;
    else if (t.lamp == PUC) t.lamp = UC;
    return t;
}
inline Target with_lamp(Target t, int lamp) {
    if (lamp == PUC) t.score = MAX_SCORE;
    else if (t.score == MAX_SCORE) t.score = MAX_SCORE - STEP;
    t.lamp = lamp;
    return t;
}
inline bool done(Target t, Target record) { return record.score >= t.score && record.lamp >= t.lamp; }

inline double volforce(double level, Target t) {
    constexpr std::array<std::pair<int, int>, 10> GRADES{{{9'900'000, 105}, {9'800'000, 102}, {9'700'000, 100}, {9'500'000, 97}, {9'300'000, 94}, {9'000'000, 91}, {8'700'000, 88}, {8'000'000, 85}, {7'000'000, 82}, {0, 80}}};
    constexpr std::array COEF{50, 100, 102, 104, 106, 110};
    int grade = 80;
    for (const auto& [from, value] : GRADES) if (t.score >= from) { grade = value; break; }
    return std::floor((level * 2 * (t.score / 10'000'000.0) * grade * COEF[static_cast<size_t>(t.lamp)]) / 1000) / 1000;
}
/** Quanto sobe o volforce total. `floor` é o VF do 50.º lugar. O recorde junta-se ao objetivo, como no jogo. */
inline double gain(double level, Target t, Target record, double floor) {
    const Target best{std::max(t.score, record.score), std::max(t.lamp, record.lamp)};
    const double before = record.score ? std::max(volforce(level, record), floor) : floor;
    return std::max(0.0, std::round((volforce(level, best) - before) * 1000) / 1000);
}
/** "MXM 19.4" → 19.4 */
inline double level_of(const std::string& label) {
    const auto space = label.rfind(' ');
    return space == std::string::npos ? 0 : std::strtod(label.c_str() + space, nullptr);
}
inline std::string gain_text(double value) {
    if (value <= 0) return "";
    char out[16];
    std::snprintf(out, sizeof(out), "+%.3f", value);
    return out;
}
}
