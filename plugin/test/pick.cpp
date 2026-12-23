// Experimenta a escolha do mapa em listas a fingir: tamanhos, velocidades e atrasos diferentes, com e sem volta.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <deque>
#include <numeric>
#include <random>
#include <vector>
#include "../src/goal.h"
#include "../src/pick.h"
#include "../src/draw.h"
#include "../src/steps.h"

using pick::Key, pick::State;

struct Game {
    std::vector<int> list;
    bool wraps = true;
    double speed = 20, delay = 0.03, frame = 1 / 120.0, now = 0, turned = 0;
    int cursor = 0;
    std::deque<std::pair<double, int>> events;
    void advance(Key key) {
        now += frame;
        turned += key == Key::right ? speed * frame : key == Key::left ? -speed * frame : 0;
        while (std::fabs(turned) >= 1) {
            const int way = turned > 0 ? 1 : -1, n = static_cast<int>(list.size());
            turned -= way;
            const int next = wraps ? (cursor + way + n) % n : std::clamp(cursor + way, 0, n - 1);
            if (next == cursor) continue;
            cursor = next;
            events.push_back({now + delay, list[cursor]});
        }
    }
    State go(pick::Picker& p, int target) {
        p.start(target, list[cursor], now);
        while (p.state() == State::moving) {
            advance(p.step(now));
            while (!events.empty() && events.front().first <= now) { p.saw(events.front().second, now); events.pop_front(); }
        }
        return p.state();
    }
};

int main() {
    std::mt19937 random(7);
    int bad = 0, runs = 0;
    double worst = 0;
    const auto check = [&](bool ok, const char* what, const Game& g) {
        runs++;
        if (!ok && bad++ < 10) std::printf("FALHOU: %s (%zu musicas, %.0f/s, atraso %.2f, volta %d)\n", what, g.list.size(), g.speed, g.delay, g.wraps);
    };
    for (const int size : {2, 3, 7, 60, 300, 1000}) for (const double speed : {4., 12., 30., 60.}) for (const double delay : {0., .03, .12, .25}) for (const bool wraps : {true, false}) {
        if (size / speed > 80) continue;
        Game g;
        g.list.resize(size);
        std::iota(g.list.begin(), g.list.end(), 1);
        std::shuffle(g.list.begin(), g.list.end(), random);
        g.wraps = wraps; g.speed = speed; g.delay = delay; g.cursor = static_cast<int>(random() % size);
        pick::Picker p;
        for (int i = 0; i < 20; i++) {
            const int target = g.list[random() % size];
            const double from = g.now;
            const auto end = g.go(p, target);
            check(end == State::done && g.list[g.cursor] == target, "chegar ao mapa", g);
            worst = std::max(worst, g.now - from);
        }
        check(g.go(p, 9999) == State::missing, "mapa que nao esta na pasta", g);
        // Outra pasta a meio: a ordem que aprendeu deixa de servir.
        for (int i = 0; i < 5; i++) {
            std::shuffle(g.list.begin(), g.list.end(), random);
            // Ao mudar de pasta, o jogo abre logo a pré-escuta da música em que ficou.
            g.events.clear();
            p.saw(g.list[g.cursor], g.now);
            const int target = g.list[random() % size];
            check(g.go(p, target) == State::done && g.list[g.cursor] == target, "depois de mudar de pasta", g);
        }
    }
    Game still;
    still.list = {1};
    pick::Picker p;
    check(still.go(p, 2) == State::stuck, "lista parada", still);
    p.start(2, 0, 0);
    check(p.state() == State::not_ready && p.step(0) == Key::none, "fora da escolha de musicas", still);
    p.start(2, 1, 0);
    check(p.step(0) != Key::none, "comecar", still);
    p.stop();
    check(p.state() == State::stopped && p.step(1) == Key::none, "parar", still);
    // Seguinte e anterior na sessão: salta os títulos, os feitos e os que não têm número, e dá a volta.
    std::vector<server::Row> rows(7);
    rows[0].kind = 'S'; rows[1].kind = 'P';
    for (int i = 2; i < 7; i++) rows[i].game_id = i * 10;
    rows[3].done = true; rows[5].game_id = 0;
    using overlay::beside, overlay::row_of;
    check(beside(rows, -1, 1) == 2 && beside(rows, -1, -1) == 6 && beside(rows, 2, 1) == 4 && beside(rows, 4, 1) == 6 && beside(rows, 6, 1) == 2 && beside(rows, 2, -1) == 6, "seguinte e anterior", still);
    check(row_of(rows, -1, 40) == 4 && row_of(rows, 6, 60) == 6 && row_of(rows, 2, 99) == -1 && row_of(rows, 2, 0) == -1, "linha atual", still);
    // Lista antiga, sem números: encontra-os pelo nome, e não adivinha quando há dois iguais.
    book::Book all;
    all[7] = {"Um", {{.label = "MXM 20"}, {.label = "EXH 17"}}};
    all[8] = all[9] = {"Dois", {{.label = "MXM 18"}}};
    std::vector<server::Row> old(4);
    for (auto& row : old) row.kind = 'I';
    old[0].text = "Um [MXM 20]"; old[1].text = "Dois [MXM 18]"; old[2].text = "Outro [MXM 18]"; old[3].text = "Um [EXH 17]"; old[3].game_id = 5;
    overlay::fill(old, all);
    check(old[0].game_id == 7 && !old[1].game_id && !old[2].game_id && old[3].game_id == 5, "numeros em falta", still);
    // Objetivos escolhidos: só no mapa certo.
    book::Book goals;
    goals[7] = {"Um", {{.meter = 4, .label = "MXM 20", .goal = "9 900 000 MAXXIVE", .difficulty = "6.0", .gain = "+0.010"}}};
    old[0].goal = old[3].goal = "antes";
    old[3].game_id = 7;
    overlay::apply(old, goals);
    check(old[0].goal == "9 900 000 MAXXIVE" && old[0].meter == 4 && old[3].goal == "antes", "objetivo escolhido", still);
    for (auto& row : rows) row.done = row.game_id != 40;
    check(beside(rows, 4, 1) == -1 && beside(rows, -1, 1) == 4 && beside({}, -1, 1) == -1, "sem mais mapas", still);
    // Mapas jogados: só na dificuldade certa e depois da hora.
    std::vector<server::Row> list(3);
    list[0].text = "Um [MXM 20]"; list[1].text = "Um [EXH 17]"; list[2].text = "Dois [HVN 18]";
    list[0].game_id = list[1].game_id = 7; list[2].game_id = 8;
    overlay::mark(list, {{7, 5, 100}, {8, 4, 50}}, 60);
    check(list[0].done && !list[1].done && !list[2].done, "mapa jogado", still);
    // Anotações: escondidos e partes marcadas, com ou sem o tamanho da chart.
    const auto noted = notes::parse("{}\nH\t8\tMXM 18\nA\t7\tMXM 20\t1000\t0-100,500-600\t0:00-0:10, 0:50-1:00\nA\t9\tMXM 18\t0\t0-96\tbar 1\nlixo");
    const auto& spans = noted.parts.at({7, "MXM 20"}).spans;
    check(noted.hidden.contains({8, "MXM 18"}) && spans.size() == 2 && spans[1].first == 0.5f && noted.parts.at({9, "MXM 18"}).spans.empty() && noted.parts.at({9, "MXM 18"}).text == "bar 1", "anotacoes", still);
    // Sorteio: todos, recomendados, e um nível; os escondidos nunca.
    using overlay::From, overlay::pool_of;
    book::Book many;
    many[1] = {"A", {{.slot = 5, .meter = 3, .label = "MXM 18.5", .difficulty = "5.0", .gain = "+0.010"}, {.slot = 3, .label = "EXH 17"}}};
    many[2] = {"B", {{.slot = 4, .meter = 5, .label = "HVN 18", .record = "9 000 000 CLEAR", .difficulty = "8.0", .gain = "+0.020"}, {.slot = 5, .meter = 2, .label = "MXM 18.2", .difficulty = "4.0", .gain = "+0.001"}}};
    const std::set<notes::Key> hidden{{2, "MXM 18.2"}};
    check(pool_of(many, {}, {}).size() == 4 && pool_of(many, hidden, {}).size() == 3 && pool_of(many, hidden, {From::recommended, {}, {}}) == std::vector<overlay::Drawn>{{1, "MXM 18.5"}}
        && pool_of(many, {}, {From::choose, {{180, true}}, {}}).size() == 3 && pool_of(many, {}, {From::choose, {{180, false}}, {}}).size() == 1 && pool_of(many, {}, {From::choose, {{180, true}}, {"MXM"}}).size() == 2
        && pool_of(many, {}, {From::choose, {{170, true}, {185, false}}, {}}).size() == 2 && pool_of(many, {}, {From::choose, {}, {"EXH", "HVN"}}).size() == 2
        && overlay::levels_of(many).size() == 5, "sorteio", still);
    const overlay::Pool saved{From::choose, {{180, true}, {185, false}}, {"MXM", "EXH"}};
    const auto back = overlay::read_pool(overlay::pool_text(saved));
    check(back.from == saved.from && back.levels == saved.levels && back.names == saved.names && overlay::read_pool("").from == From::any && overlay::read_pool("9\t-1,x\tABC").levels.empty(), "sorteio guardado", still);
    // Contas do objetivo: os mesmos casos do site.
    const auto vf = [](double level, int score, int lamp) { return std::lround(goal::volforce(level, {score, lamp}) * 1000); };
    check(vf(19, 9'800'000, 2) == 387 && vf(19, 9'899'999, 2) == 391 && vf(19, 9'900'000, 2) == 402 && vf(18.6, 9'900'000, 4) == 409 && vf(18.5, 9'950'000, 3) == 402
        && vf(20.9, 10'000'000, 5) == 482 && vf(17.5, 9'700'000, 1) == 339 && vf(19.4, 8'500'000, 0) == 140, "volforce", still);
    const auto record = goal::read("9\u00a0921\u00a0281 CLEAR");
    check(record.score == 9'921'281 && record.lamp == 1 && goal::text(record) == "9 921 281 CLEAR" && !goal::read("").score, "ler um recorde", still);
    // O mesmo que a app mostrou: MAYHEM 20 com 9.950M MAXXIVE dava +0.018, e o 50.o lugar vale 0.406.
    check(goal::gain_text(goal::gain(20, {9'950'000, 3}, record, 0.406)) == "+0.018" && goal::gain(20, {9'000'000, 3}, {}, 0.406) == 0, "ganho", still);
    check(goal::with_score({9'990'000, 3}, 10'000'000).lamp == goal::PUC && goal::with_lamp({10'000'000, 5}, 3).score == 9'990'000 && goal::with_lamp({9'000'000, 1}, 5).score == 10'000'000, "PUC so com 10M", still);
    std::printf("escolha do mapa: %d de %d, a mais demorada %.0f s\n", runs - bad, runs, worst);
    return bad ? 1 : 0;
}
