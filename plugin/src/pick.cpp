#include "pick.h"

#include <algorithm>

namespace pick {
namespace {
/** Sem passar por nenhuma música durante este tempo, a lista acabou desse lado. */
constexpr double END = 1.5;
/** O jogo avisa um pouco depois de mexer: espera antes de acreditar que parou. */
constexpr double REST = 0.35;
constexpr double PULSE = 0.03, PULSE_MAX = 0.5;
constexpr double LIMIT = 180;
/** Máximo de músicas antes do mapa em que começa a travar. */
constexpr int BRAKE_MAX = 25;
constexpr int TRIES = 90;
constexpr Key other(Key way) { return way == Key::right ? Key::left : Key::right; }
}

void Picker::start(int target, int at, double now) {
    target_ = target;
    steps_ = turns_ = tries_ = 0;
    pulse_ = PULSE;
    began_ = now;
    if (!at || !target) { finish(State::not_ready); return; }
    at_ = at;
    if (at == target) { finish(State::done); return; }
    state_ = State::moving;
    aim(now);
}

int Picker::walk(const std::map<int, int>& next) const {
    int at = at_;
    for (int n = 0; n <= static_cast<int>(next.size()); n++) {
        if (at == target_) return n;
        const auto found = next.find(at);
        if (found == next.end()) return -1;
        at = found->second;
    }
    return -1;
}

Picker::Route Picker::route() const {
    const int right = walk(right_), left = walk(left_);
    if (right < 0 && left < 0) return {};
    return left < 0 || (right >= 0 && right <= left) ? Route{Key::right, right} : Route{Key::left, left};
}

void Picker::sweep(Key way, double now) {
    phase_ = Phase::sweep;
    way_ = way;
    swept_ = 0;
    moved_ = now;
}

void Picker::settle(double now) {
    phase_ = Phase::settle;
    coast_ = 0;
    until_ = now + REST;
}

/** Decide como continuar, com o cursor parado. */
void Picker::aim(double now) {
    if (++tries_ > TRIES) { finish(State::stuck); return; }
    const auto r = route();
    if (r.way == Key::none) { sweep(way_ == Key::none ? Key::right : way_, now); return; }
    if (r.steps > brake_) { sweep(r.way, now); return; }
    phase_ = Phase::pulse;
    way_ = r.way;
    pulsed_from_ = at_;
    pulse_steps_ = 0;
    moved_ = now;
    until_ = now + pulse_;
}

void Picker::saw(int song, double now) {
    if (song == at_) return;
    const int before = std::exchange(at_, song);
    if (state_ != State::moving) return;
    steps_++;
    swept_++;
    pulse_steps_++;
    moved_ = now;
    auto& ahead = way_ == Key::right ? right_ : left_;
    auto& behind = way_ == Key::right ? left_ : right_;
    // Se a lista já não bate certo, o jogador mudou de pasta ou de ordem: começa a aprender outra vez.
    const auto known = ahead.find(before);
    if (known != ahead.end() && known->second != song) { right_.clear(); left_.clear(); }
    ahead[before] = song;
    behind[song] = before;
    if (phase_ == Phase::settle) { coast_++; until_ = now + REST; return; }
    if (phase_ != Phase::sweep) return;
    if (song == target_) { settle(now); return; }
    if (swept_ == 1) first_ = {before, song};
    else if (first_ == std::pair{before, song}) { finish(State::missing); return; }
    const auto r = route();
    if (r.way == way_ && r.steps <= brake_) settle(now);
}

Key Picker::step(double now) {
    if (state_ != State::moving) return Key::none;
    if (now - began_ > LIMIT) { finish(State::stuck); return Key::none; }
    if (phase_ == Phase::sweep) {
        if (now - moved_ <= END) return way_;
        // Fim da lista deste lado: tenta uma vez o outro.
        if (++turns_ > 1) { finish(steps_ ? State::missing : State::stuck); return Key::none; }
        right_.clear();
        left_.clear();
        sweep(other(way_), now);
        return Key::none;
    }
    if (phase_ == Phase::settle) {
        if (now < until_) return Key::none;
        brake_ = std::clamp(coast_ + 1, brake_, BRAKE_MAX);
        if (at_ == target_) finish(State::done);
        else aim(now);
        return Key::none;
    }
    if (now < until_) return way_;
    if (now - std::max(until_, moved_) < REST) return Key::none;
    // Acerta a duração do toque: um toque deve andar uma música.
    if (at_ == pulsed_from_) {
        // Nem um toque comprido mexe: a ordem que conhecia já não serve e a lista acaba deste lado.
        if (pulse_ >= PULSE_MAX) {
            pulse_ = PULSE;
            right_.clear();
            left_.clear();
            sweep(other(way_), now);
            return Key::none;
        }
        pulse_ = std::min(pulse_ * 1.6, PULSE_MAX);
    }
    else if (pulse_steps_ > 1) pulse_ = std::max(pulse_ * 0.6, 0.008);
    if (at_ == target_) finish(State::done);
    else aim(now);
    return Key::none;
}
}
