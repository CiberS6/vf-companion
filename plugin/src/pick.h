#pragma once
#include <map>
#include <utility>

// Anda pela lista de músicas até à escolhida. Só decide que lado do knob manter carregado: quem o carrega é o
// overlay. Não conhece a ordem da lista; vê por onde passa e lembra-se dela para a vez seguinte.
namespace pick {
/** Os números vão para a app: não mudar a ordem. */
enum class State { idle, moving, done, missing, stuck, stopped, not_ready };
enum class Key { none, left, right };

class Picker {
public:
    /** `at` é a música atual, ou 0 se o jogo não estiver na escolha de músicas. */
    void start(int target, int at, double now);
    void stop() { if (state_ == State::moving) finish(State::stopped); }
    /** O cursor passou por uma música. Chama-se por ordem, também quando é o jogador a mexer. */
    void saw(int song, double now);
    /** Lado a manter carregado nesta imagem. */
    Key step(double now);
    State state() const { return state_; }
    int target() const { return target_; }
    int steps() const { return steps_; }
private:
    enum class Phase { sweep, settle, pulse };
    struct Route { Key way = Key::none; int steps = 0; };
    void finish(State state) { state_ = state; }
    /** Caminho mais curto pelo que já se conhece da lista. */
    Route route() const;
    int walk(const std::map<int, int>& next) const;
    void sweep(Key way, double now);
    void settle(double now);
    void aim(double now);

    State state_ = State::idle;
    Phase phase_ = Phase::sweep;
    int target_ = 0, at_ = 0, steps_ = 0;
    /** Para que lado vai agora; as músicas vistas ligam-se nesse sentido. */
    Key way_ = Key::none;
    std::map<int, int> right_, left_;
    /** Primeiro passo deste varrimento: quando se repete, a lista deu a volta. */
    std::pair<int, int> first_{};
    int swept_ = 0, turns_ = 0, tries_ = 0;
    /** Músicas que ainda passam depois de largar o knob; aprende-se a cada travagem. */
    int coast_ = 0, brake_ = 3;
    double began_ = 0, moved_ = 0, until_ = 0;
    /** Toque curto: quanto dura, e se ainda está carregado. */
    double pulse_ = 0;
    int pulsed_from_ = 0, pulse_steps_ = 0;
};
}
