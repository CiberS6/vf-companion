#include "overlay.h"

#include <windows.h>
#include <d3d9.h>
#include <cfloat>
#include <chrono>
#include <array>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <random>
#include <string>
#include <utility>
#include <vector>

#include "imgui.h"
#include "imgui_impl_dx9.h"
#include "config.h"
#include "draw.h"
#include "goal.h"
#include "jump.h"
#include "pick.h"
#include "server.h"
#include "update.h"
#include "steps.h"
#include "watch.h"

namespace overlay {
namespace {
using Clock = std::chrono::steady_clock;

constexpr int TOGGLE_KEY = VK_HOME;
/** O jogo tem 1080 de largura; noutros tamanhos a janela cresce ou encolhe com ele. */
constexpr float BASE_WIDTH = 1080.0f;

ImGuiContext* context = nullptr;
bool backend = false;
bool visible = false;
bool key_was_down = false;
char game[32] = "?";
Clock::time_point last;
config::Options options;
std::string window_file;
std::vector<server::Row> rows;
/** Diferente de qualquer revisão, para ler a primeira. */
unsigned seen = ~0u;
void (*write_log)(const char*) = nullptr;
/** Música e dificuldade atuais, vistas pelos ficheiros que o jogo abriu. */
int song = 0, slot = 0;
/** O jogo está na escolha de músicas: abriu uma pré-escuta e ainda nenhuma chart. */
bool choosing = false;

/** Mapa que o jogador começou, e quando. Só conta como jogado se ficar nele este tempo: uma desistência rápida não conta. */
struct Playing { int game_id = 0, slot = 0; double since = 0; } playing;
double play_time() {
    static const char* test = std::getenv("VFCOMPANION_TEST_PLAY");
    return test ? std::atof(test) : 90.0;
}

/** Números dos botões no spicesdk_io.h do spice2x. */
constexpr unsigned BT_A = 3, START = 9, KNOB_LEFT = 12, KNOB_RIGHT = 13;
Buttons buttons;
pick::Picker picker;
pick::Key holding = pick::Key::none;
/** Salto direto a decorrer: a música, e até quando se espera por ele. */
int jumping = 0;
double jump_until = 0;
constexpr double JUMP_WAIT = 1.5;
/** Música pedida num botão desta janela, ou -1. */
int asked = -1;
/** Linha da sessão escolhida em último lugar. */
int chosen = -1;
const Clock::time_point began = Clock::now();

void hold(pick::Key key) {
    if (key == holding || !buttons.press) return;
    if (holding != pick::Key::none) buttons.press(holding == pick::Key::left ? KNOB_LEFT : KNOB_RIGHT, false);
    if (key != pick::Key::none) buttons.press(key == pick::Key::left ? KNOB_LEFT : KNOB_RIGHT, true);
    holding = key;
}

/** Do mais fácil ao mais difícil, como na app; o primeiro é "sem estimativa". */
const ImVec4 METERS[] = {{.6f, .65f, .6f, 1}, {.35f, .9f, .55f, 1}, {.63f, 1, .12f, 1}, {1, .85f, .25f, 1}, {1, .6f, .25f, 1}, {1, .38f, .38f, 1}};
const ImVec4 LIME(0.63f, 1.0f, 0.12f, 1), SOFT(0.66f, 0.72f, 0.66f, 1), WARN(1, 0.6f, 0.25f, 1);

/** Letra do Windows com japonês, coreano e chinês. No Wine não existem: usa-se a japonesa que vem na pasta do jogo, e a do ImGui para o resto. */
void fonts() {
    wchar_t windows[MAX_PATH]{};
    GetWindowsDirectoryW(windows, MAX_PATH);
    static const char* test = std::getenv("VFCOMPANION_TEST_FONTS");
    const auto folder = test ? std::filesystem::path(test) : std::filesystem::path(windows) / L"Fonts";
    ImFontConfig next;
    // Os espaços especiais dos números ("9 930 000") faltam em algumas letras e saíam como "?": desenham-se como um espaço normal.
    const auto spaces = [] { for (const ImWchar c : {ImWchar(0xA0), ImWchar(0x202F), ImWchar(0x2009)}) ImGui::GetIO().Fonts->Fonts[0]->AddRemapCodepoint(c, 0x20); };
    const auto add = [&](const std::filesystem::path& path) {
        std::error_code error;
        if (!std::filesystem::is_regular_file(path, error)) return;
        const auto text = path.u8string();
        if (ImGui::GetIO().Fonts->AddFontFromFileTTF(reinterpret_cast<const char*>(text.c_str()), 16.0f, &next)) next.MergeMode = true;
    };
    for (const wchar_t* name : {L"meiryo.ttc", L"YuGothM.ttc", L"malgun.ttf", L"msyh.ttc"}) add(folder / name);
    if (next.MergeMode) return spaces();
    add(config::folder().parent_path() / L"data" / L"graphics" / L"font" / L"DF-HeiSeiMaruGothic-W4.ttc");
    // Pedida pelo nome: AddFontDefault escolhe entre duas conforme o tamanho e queixa-se quando ele muda.
    ImGui::GetIO().Fonts->AddFontDefaultVector(next.MergeMode ? &next : nullptr);
    spaces();
}

bool down(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }

bool in_front(HWND window) {
    return window && GetAncestor(GetForegroundWindow(), GA_ROOT) == GetAncestor(window, GA_ROOT);
}

void style() {
    ImGui::StyleColorsDark();
    auto& s = ImGui::GetStyle();
    s.WindowRounding = 6;
    s.WindowPadding = ImVec2(14, 12);
    const ImVec4 dark(0.03f, 0.07f, 0.04f, 1), green(0.10f, 0.22f, 0.08f, 1), raised(0.16f, 0.32f, 0.12f, 1);
    s.Colors[ImGuiCol_WindowBg] = s.Colors[ImGuiCol_PopupBg] = dark;
    s.Colors[ImGuiCol_Border] = LIME;
    s.Colors[ImGuiCol_TitleBg] = green;
    s.Colors[ImGuiCol_TitleBgActive] = green;
    for (const auto c : {ImGuiCol_Button, ImGuiCol_Header, ImGuiCol_FrameBg}) s.Colors[c] = green;
    for (const auto c : {ImGuiCol_ButtonHovered, ImGuiCol_ButtonActive, ImGuiCol_HeaderHovered, ImGuiCol_HeaderActive, ImGuiCol_FrameBgHovered, ImGuiCol_FrameBgActive}) s.Colors[c] = raised;
    for (const auto c : {ImGuiCol_CheckMark, ImGuiCol_SliderGrab, ImGuiCol_SliderGrabActive}) s.Colors[c] = LIME;
    s.Colors[ImGuiCol_Tab] = dark;
    for (const auto c : {ImGuiCol_TabHovered, ImGuiCol_TabSelected}) s.Colors[c] = raised;
    s.Colors[ImGuiCol_TabSelectedOverline] = LIME;
    s.Colors[ImGuiCol_ResizeGrip] = green;
    s.Colors[ImGuiCol_ResizeGripHovered] = LIME;
}

/** Roda do rato: lê as mensagens da janela do jogo e tira-lhe só as que são para a nossa. */
std::atomic_int wheel = 0;
std::atomic_bool over = false;
HHOOK wheel_hook = nullptr;
LRESULT CALLBACK on_message(int code, WPARAM removed, LPARAM data) {
    if (code == HC_ACTION && removed == PM_REMOVE && over) {
        auto* message = reinterpret_cast<MSG*>(data);
        if (message->message == WM_MOUSEWHEEL) {
            wheel += GET_WHEEL_DELTA_WPARAM(message->wParam);
            message->message = WM_NULL;
        }
    }
    return CallNextHookEx(nullptr, code, removed, data);
}
void listen_wheel(HWND window) {
    if (wheel_hook || !window) return;
    DWORD process = 0;
    const DWORD thread = GetWindowThreadProcessId(window, &process);
    if (thread && process == GetCurrentProcessId()) wheel_hook = SetWindowsHookExW(WH_GETMESSAGE, on_message, nullptr, thread);
    if (!wheel_hook && write_log) write_log("no mouse wheel");
}
void stop_wheel() {
    if (wheel_hook) UnhookWindowsHookEx(std::exchange(wheel_hook, nullptr));
    over = false;
    wheel = 0;
}

void mouse(HWND window, const SPICE_SDK_D3D9_FRAME& frame) {
    auto& io = ImGui::GetIO();
    POINT at{};
    RECT client{};
    const bool usable = in_front(window) && GetCursorPos(&at) && ScreenToClient(window, &at)
        && GetClientRect(window, &client) && client.right > 0 && client.bottom > 0;
    static const char* test = std::getenv("VFCOMPANION_TEST_MOUSE");
    if (test) {
        // "x,y" põe lá o rato; "x,y,1" também carrega. Vários separados por ";": um de cada vez, e fica no último.
        float x = 0, y = 0;
        int click = 0;
        static const int first = ImGui::GetFrameCount();
        const int frame_at = ImGui::GetFrameCount() - first;
        const char* step = test;
        for (int left = frame_at / 20; left > 0; left--) { const char* next = std::strchr(step, ';'); if (!next) { step = nullptr; break; } step = next + 1; }
        const char* last_step = std::strrchr(test, ';');
        std::sscanf(step ? step : last_step ? last_step + 1 : test, "%f,%f,%d", &x, &y, &click);
        io.AddMousePosEvent(x, y);
        io.AddMouseButtonEvent(0, click && step && frame_at % 20 > 14);
    } else if (usable) {
        io.AddMousePosEvent(static_cast<float>(at.x) * frame.width / client.right,
            static_cast<float>(at.y) * frame.height / client.bottom);
    } else {
        io.AddMousePosEvent(-FLT_MAX, -FLT_MAX);
    }
    if (!test) io.AddMouseButtonEvent(0, usable && down(GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON));
    if (const int turned = wheel.exchange(0)) io.AddMouseWheelEvent(0, static_cast<float>(turned) / WHEEL_DELTA);
    // Do último desenho: chega para saber de quem é a próxima volta da roda.
    over = (usable || test) && io.WantCaptureMouse;
    // Só mostra o rato quando está em cima da nossa janela.
    io.MouseDrawCursor = usable && io.WantCaptureMouse;
}

/** Texto à direita da linha atual. */
void right(const std::string& text, const ImVec4& colour) {
    ImGui::SameLine();
    const float x = ImGui::GetWindowContentRegionMax().x - ImGui::CalcTextSize(text.c_str()).x;
    if (x > ImGui::GetCursorPosX()) ImGui::SetCursorPosX(x);
    ImGui::TextColored(colour, "%s", text.c_str());
}

/** Atualiza a música atual. Corre em todas as imagens, mesmo com a janela escondida. */
void follow() {
    const double now = std::chrono::duration<double>(Clock::now() - began).count();
    const auto opened = watch::take();
    for (const auto& s : opened) {
        // Ao arrancar, o jogo abre dezenas de charts sem ninguém ter escolhido nada.
        if (s.chart && !song) continue;
        // Só conta se o jogador vinha da escolha de músicas e desta música: a demonstração do jogo também abre charts.
        if (!s.chart || s.game_id != song) playing = {};
        else if (choosing) playing = {s.game_id, s.slot, now};
        choosing = !s.chart;
        if (s.chart) picker.stop();
        else picker.saw(s.game_id, now);
        if (jumping && (s.chart || s.game_id == jumping)) {
            jump::clear();
            if (!s.chart) picker.start(jumping, jumping, now);
            jumping = 0;
        }
        // Ao parar noutra música, a dificuldade só se sabe quando abrir a chart.
        slot = s.slot ? s.slot : s.game_id == song ? slot : 0;
        song = s.game_id;
        if (write_log) {
            char line[80];
            std::snprintf(line, sizeof(line), "%s %04d, difficulty %d", s.chart ? "chart" : "preview", s.game_id, s.slot);
            write_log(line);
        }
    }
    if (song) server::set_now(song, slot);
    if (playing.game_id && now - playing.since >= play_time()) {
        server::add_play(playing.game_id, playing.slot);
        playing = {};
    }

    int wanted = std::exchange(asked, -1);
    if (server::take_pick(wanted) || wanted >= 0) {
        if (jumping) jump::clear();
        jumping = 0;
        if (wanted && choosing && wanted != song && jump::hold(wanted)) {
            jumping = wanted;
            jump_until = now + JUMP_WAIT;
        } else if (wanted) picker.start(wanted, choosing && buttons.press ? song : 0, now);
        else picker.stop();
    }
    if (jumping && (now > jump_until || !jump::hold(jumping))) {
        // O jogo não saltou: vai lá pelo knob.
        jump::clear();
        if (write_log) write_log("direct jump failed, using the knob");
        picker.start(std::exchange(jumping, 0), choosing && buttons.press ? song : 0, now);
    }
    if (jumping) {
        server::set_pick(static_cast<int>(pick::State::moving), jumping);
        return;
    }
    const bool moving = picker.state() == pick::State::moving;
    // Qualquer botão do jogador cancela: BT, FX ou START.
    if (moving) for (unsigned id = BT_A; id <= START; id++) if (buttons.held(id)) picker.stop();
    hold(picker.step(now));
    server::set_pick(static_cast<int>(picker.state()), picker.target());
    if (moving && picker.state() != pick::State::moving && write_log) {
        char line[80];
        std::snprintf(line, sizeof(line), "pick %04d: result %d, %d steps", picker.target(), static_cast<int>(picker.state()), picker.steps());
        write_log(line);
    }
}

/** O que se passa com o último salto, por cima dos separadores. */
void travel() {
    const auto state = picker.state();
    if (state == pick::State::moving) {
        const auto all = server::charts();
        const auto to = all->find(picker.target());
        ImGui::TextColored(LIME, "Going to");
        ImGui::TextWrapped("%s", to == all->end() ? "the chosen song" : to->second.title.c_str());
        if (ImGui::Button("Stop")) picker.stop();
        ImGui::SameLine();
        ImGui::TextColored(SOFT, "or press any button");
        ImGui::Separator();
    }
    const char* problem = state == pick::State::missing ? "That song is not in this folder."
        : state == pick::State::stuck ? "The song list did not move."
        : state == pick::State::not_ready ? "Stop on a song in song select first." : nullptr;
    if (problem) ImGui::TextColored(WARN, "%s", problem);
}

/** Mapa cujo objetivo se está a mudar na janela; game_id 0 = nenhum. */
struct Editing { int game_id = 0; std::string title, label; goal::Target target, record; bool own = false; } editing;

/** Começa no objetivo que se vê agora ou, sem ele, no passo a seguir ao recorde. */
void edit(int game_id, const std::string& label) {
    const auto all = server::charts();
    const auto found = all->find(game_id);
    if (found == all->end()) return;
    for (const auto& c : found->second.charts) {
        if (c.label != label) continue;
        const auto goals = server::goals();
        const auto* own = chosen_goal(*goals, game_id, label);
        editing = {game_id, found->second.title, label, goal::read(own ? own->goal : c.goal), goal::read(c.record), own != nullptr};
        if (!editing.target.score) editing.target = editing.record.score >= 8'000'000 ? goal::with_score(editing.record, editing.record.score / goal::STEP * goal::STEP + goal::STEP) : goal::Target{9'800'000, 1};
    }
}

void editor() {
    auto& e = editing;
    ImGui::PushFont(nullptr, ImGui::GetStyle().FontSizeBase * 1.2f);
    ImGui::TextWrapped("%s", e.title.c_str());
    ImGui::PopFont();
    ImGui::TextColored(LIME, "%s", e.label.c_str());
    right(e.record.score ? goal::text(e.record) : "never played", SOFT);
    ImGui::Spacing();
    const float gap = ImGui::GetStyle().ItemSpacing.x, full = ImGui::GetContentRegionAvail().x;
    const float step = ImGui::GetFrameHeight() * 1.4f;
    // Ficar a carregar repete, para não ser preciso clicar vinte vezes.
    ImGui::PushItemFlag(ImGuiItemFlags_ButtonRepeat, true);
    if (ImGui::Button("-", ImVec2(step, 0))) e.target = goal::with_score(e.target, (e.target.score - 1) / goal::STEP * goal::STEP);
    ImGui::SameLine();
    const auto score = goal::score_text(e.target.score);
    ImGui::SetCursorPosX(ImGui::GetCursorPosX() + std::max(0.0f, (full - 2 * (step + gap) - ImGui::CalcTextSize(score.c_str()).x) / 2));
    ImGui::AlignTextToFramePadding();
    ImGui::TextUnformatted(score.c_str());
    ImGui::SameLine(ImGui::GetStyle().WindowPadding.x + full - step);
    if (ImGui::Button("+", ImVec2(step, 0))) e.target = goal::with_score(e.target, e.target.score / goal::STEP * goal::STEP + goal::STEP);
    ImGui::PopItemFlag();
    const auto choice = [](const char* name, bool on, float width) {
        ImGui::PushStyleColor(ImGuiCol_Text, on ? LIME : SOFT);
        ImGui::PushStyleColor(ImGuiCol_Button, ImGui::GetStyleColorVec4(on ? ImGuiCol_ButtonHovered : ImGuiCol_Button));
        const bool hit = ImGui::Button(name, ImVec2(width, 0));
        ImGui::PopStyleColor(2);
        return hit;
    };
    static constexpr std::array<std::pair<const char*, int>, 5> QUICK{{{"9.70", 9'700'000}, {"9.80", 9'800'000}, {"9.90", 9'900'000}, {"9.93", 9'930'000}, {"9.95", 9'950'000}}};
    for (size_t i = 0; i < QUICK.size(); i++) {
        if (i) ImGui::SameLine();
        if (choice(QUICK[i].first, e.target.score == QUICK[i].second, (full - 4 * gap) / 5)) e.target = goal::with_score(e.target, QUICK[i].second);
    }
    for (int lamp = 1; lamp <= goal::PUC; lamp++) {
        if (lamp != 1 && lamp != 4) ImGui::SameLine();
        if (choice(goal::LAMPS[static_cast<size_t>(lamp)], e.target.lamp == lamp, lamp < 4 ? (full - 2 * gap) / 3 : (full - gap) / 2)) e.target = goal::with_lamp(e.target, lamp);
    }
    ImGui::Spacing();
    const bool done = goal::done(e.target, e.record);
    const double floor = server::floor_vf();
    if (done) ImGui::TextColored(SOFT, "Already done");
    else if (floor < 0) ImGui::TextColored(SOFT, "Open the app to see the gain");
    else {
        const double gain = goal::gain(goal::level_of(e.label), e.target, e.record, floor);
        if (gain > 0) ImGui::TextColored(LIME, "%s VF", goal::gain_text(gain).c_str());
        else ImGui::TextColored(SOFT, "No VF gain");
    }
    ImGui::Spacing();
    bool close = false;
    ImGui::BeginDisabled(done);
    if (ImGui::Button("Save")) { server::choose_goal(e.game_id, e.label, e.target.score, e.target.lamp); close = true; }
    ImGui::EndDisabled();
    if (e.own) {
        ImGui::SameLine();
        if (ImGui::Button("Use suggested")) { server::choose_goal(e.game_id, e.label, 0, 0); close = true; }
    }
    ImGui::SameLine();
    if (ImGui::Button("Cancel")) close = true;
    if (close) e.game_id = 0;
}

/** As partes que o jogador marcou na app: onde ficam na música e os tempos. */
void marked(const notes::Parts& parts) {
    const auto at = ImGui::GetCursorScreenPos();
    const float width = ImGui::GetContentRegionAvail().x, height = ImGui::GetTextLineHeight() * 0.3f;
    if (!parts.spans.empty()) {
        auto* list = ImGui::GetWindowDrawList();
        list->AddRectFilled(at, ImVec2(at.x + width, at.y + height), ImGui::GetColorU32(ImGuiCol_FrameBg));
        for (const auto& [from, to] : parts.spans) list->AddRectFilled(ImVec2(at.x + from * width, at.y), ImVec2(at.x + std::max(to * width, from * width + 3), at.y + height), ImGui::GetColorU32(LIME));
        ImGui::Dummy(ImVec2(width, height));
    }
    ImGui::PushStyleColor(ImGuiCol_Text, SOFT);
    ImGui::TextWrapped("Practice: %s", parts.text.c_str());
    ImGui::PopStyleColor();
}

/** Passado este tempo já não interessa. É o LAST_PLAY_MS da app. */
constexpr long long LAST_PLAY_MS = 12 * 3600'000LL;

/** A última play, quando o score chega ao Kamaitachi. O plugin não a lê do jogo: é a app que a envia. */
void last_play() {
    const auto play = server::last_play();
    const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    if (!play->at || now - play->at > LAST_PLAY_MS) return;
    ImGui::Spacing();
    ImGui::Separator();
    ImGui::TextColored(SOFT, "Last play");
    right(play->label, LIME);
    ImGui::TextWrapped("%s", play->title.c_str());
    ImGui::TextUnformatted(play->result.c_str());
    right(play->gain.empty() ? "" : play->gain + " VF", LIME);
    const auto& n = play->note;
    const std::string text = n == "first" ? "First play" : n == "score" ? "New record, +" + play->points : n == "clear" ? "New clear"
        : n == "below" ? play->points + " below your record" : n == "same" ? "Same as your record" : "";
    ImGui::TextColored(n == "below" || n == "same" ? SOFT : LIME, "%s", text.c_str());
    if (play->goal) right("Goal achieved", LIME);
}

void current_map() {
    if (!song) { ImGui::TextWrapped("Stop on a song to see your records and the next goal."); return; }
    const auto all = server::charts();
    const auto found = all->find(song);
    if (found == all->end()) {
        if (all->empty()) ImGui::TextWrapped("Open the app and connect it once to see your records here.");
        else ImGui::TextColored(SOFT, "Song %04d: nothing to show", song);
        return;
    }
    ImGui::PushFont(nullptr, ImGui::GetStyle().FontSizeBase * 1.2f);
    ImGui::TextWrapped("%s", found->second.title.c_str());
    ImGui::PopFont();
    const auto goals = server::goals();
    const auto noted = server::marks();
    for (const auto& usual : found->second.charts) {
        const auto* own = chosen_goal(*goals, song, usual.label);
        const auto& c = own ? *own : usual;
        // Com a dificuldade conhecida, as outras ficam apagadas.
        const bool faded = slot && c.slot != slot;
        if (faded) ImGui::PushStyleVar(ImGuiStyleVar_Alpha, 0.45f);
        ImGui::PushID(usual.label.c_str());
        if (ImGui::SmallButton("Goal")) edit(song, usual.label);
        ImGui::PopID();
        ImGui::SameLine();
        ImGui::TextColored(LIME, "%s", usual.label.c_str());
        right(usual.record, SOFT);
        if (!c.goal.empty()) {
            // A verde, o objetivo que o jogador escolheu na app.
            ImGui::TextColored(own ? LIME : ImGui::GetStyleColorVec4(ImGuiCol_Text), "%s %s", own ? "My goal:" : ">", c.goal.c_str());
            right(c.gain + (c.difficulty.empty() ? "" : "   " + c.difficulty), METERS[c.meter]);
        }
        if (const auto parts = noted->parts.find({song, usual.label}); parts != noted->parts.end()) marked(parts->second);
        if (faded) ImGui::PopStyleVar();
    }
}

/** Como vai a importação de scores, que é a app que faz. */
void import_status() {
    const auto text = server::import_status();
    if (text.empty()) return;
    ImGui::Spacing();
    ImGui::Separator();
    ImGui::TextColored(SOFT, "Score import");
    ImGui::TextWrapped("%s", text.c_str());
}

void current() {
    current_map();
    last_play();
    import_status();
}

void go(int row) {
    if (row < 0) return;
    chosen = row;
    asked = rows[row].game_id;
}

void session() {
    if (rows.empty()) {
        ImGui::TextWrapped("Open the Session tab in the app and connect it with the code in Settings.");
        return;
    }
    const int here = row_of(rows, chosen, song);
    const int next = beside(rows, here, 1), previous = beside(rows, here, -1);
    // Só dá para saltar na escolha de músicas.
    ImGui::BeginDisabled(!choosing || next < 0);
    const float half = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x) / 2;
    if (ImGui::Button("< Previous", ImVec2(half, 0))) go(previous);
    ImGui::SameLine();
    if (ImGui::Button("Next >", ImVec2(half, 0))) go(next);
    ImGui::EndDisabled();
    // A lista anda por baixo dos botões, que ficam sempre à vista.
    if (ImGui::BeginChild("maps")) {
        for (int i = 0; i < static_cast<int>(rows.size()); i++) {
            const auto& r = rows[i];
            if (r.kind == 'S') { ImGui::TextWrapped("%s", r.text.c_str()); continue; }
            if (r.kind == 'P') { ImGui::Spacing(); ImGui::TextColored(LIME, "%s", r.text.c_str()); ImGui::Separator(); continue; }
            ImGui::PushID(i);
            if (r.game_id) {
                ImGui::BeginDisabled(!choosing || i == here);
                if (ImGui::SmallButton("Go")) go(i);
                ImGui::EndDisabled();
                ImGui::SameLine();
                if (ImGui::SmallButton("Goal")) edit(r.game_id, label_of(r));
                ImGui::SameLine();
            }
            if (r.done) ImGui::PushStyleVar(ImGuiStyleVar_Alpha, 0.45f);
            ImGui::PushStyleColor(ImGuiCol_Text, i == here ? LIME : ImGui::GetStyleColorVec4(ImGuiCol_Text));
            ImGui::TextWrapped("%s%s", r.done ? "OK  " : "", r.text.c_str());
            ImGui::PopStyleColor();
            if (!r.done && !(r.goal.empty() && r.difficulty.empty() && r.gain.empty())) {
                ImGui::TextColored(SOFT, "%s", r.goal.c_str());
                right(r.gain + (r.difficulty.empty() ? "" : "   " + r.difficulty), METERS[r.meter]);
            }
            if (r.done) ImGui::PopStyleVar();
            ImGui::PopID();
        }
    }
    ImGui::EndChild();
}

std::string short_level(Level l) {
    const auto whole = std::to_string(l.tenths / 10);
    return l.whole ? whole : whole + "." + std::to_string(l.tenths % 10);
}

void random_map() {
    static std::string stored = config::read_file(config::folder() / L"random.txt", 1000);
    static Pool pool = read_pool(stored);
    static Drawn drawn;
    static bool empty = false;
    static std::mt19937 dice{std::random_device{}()};
    const auto all = server::charts();
    if (all->empty()) { ImGui::TextWrapped("Open the app and connect it once to draw a random chart."); return; }
    static decltype(server::charts()) known;
    static std::vector<Level> levels;
    if (known != all) { known = all; levels = levels_of(*all); }
    static constexpr std::array<std::pair<const char*, From>, 3> FROM{{{"Any chart", From::any}, {"Recommended", From::recommended}, {"Choose", From::choose}}};
    for (const auto& [name, from] : FROM) {
        if (from != From::any) ImGui::SameLine();
        if (ImGui::RadioButton(name, pool.from == from)) pool.from = from;
    }
    if (pool.from == From::choose) {
        const float half = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x) / 2;
        // O menu fica aberto, para escolher vários de seguida.
        const auto pick = [](const char* name, bool on) { return ImGui::Selectable(name, on, ImGuiSelectableFlags_NoAutoClosePopups); };
        std::string levels_shown, names_shown;
        for (const auto& l : pool.levels) levels_shown += (levels_shown.empty() ? "" : ", ") + short_level(l);
        for (const auto& n : pool.names) names_shown += (names_shown.empty() ? "" : ", ") + n;
        ImGui::SetNextItemWidth(half);
        if (ImGui::BeginCombo("##levels", levels_shown.empty() ? "All levels" : levels_shown.c_str())) {
            if (pick("All levels", pool.levels.empty())) pool.levels.clear();
            for (const auto& l : levels) if (pick(((l.whole ? "Level " : "   ") + short_level(l)).c_str(), std::find(pool.levels.begin(), pool.levels.end(), l) != pool.levels.end())) toggle(pool.levels, l);
            ImGui::EndCombo();
        }
        ImGui::SameLine();
        ImGui::SetNextItemWidth(half);
        if (ImGui::BeginCombo("##names", names_shown.empty() ? "All difficulties" : names_shown.c_str())) {
            if (pick("All difficulties", pool.names.empty())) pool.names.clear();
            for (const std::string name : NAMES) if (pick(name.c_str(), std::find(pool.names.begin(), pool.names.end(), name) != pool.names.end())) toggle(pool.names, name);
            ImGui::EndCombo();
        }
    }
    if (const auto text = pool_text(pool); text != stored) config::write_file(config::folder() / L"random.txt", stored = text);
    if (ImGui::Button(drawn.game_id ? "Draw another" : "Draw", ImVec2(-1, 0))) {
        auto maps = pool_of(*all, server::marks()->hidden, pool);
        if (maps.size() > 1) std::erase(maps, drawn);
        empty = maps.empty();
        drawn = empty ? Drawn{} : maps[std::uniform_int_distribution<size_t>(0, maps.size() - 1)(dice)];
    }
    if (empty) ImGui::TextColored(WARN, "No chart like that.");
    const auto found = all->find(drawn.game_id);
    if (found == all->end()) return;
    for (const auto& usual : found->second.charts) {
        if (usual.label != drawn.label) continue;
        const auto goals = server::goals();
        const auto* own = chosen_goal(*goals, drawn.game_id, drawn.label);
        const auto& c = own ? *own : usual;
        ImGui::Spacing();
        ImGui::PushFont(nullptr, ImGui::GetStyle().FontSizeBase * 1.2f);
        ImGui::TextWrapped("%s", found->second.title.c_str());
        ImGui::PopFont();
        ImGui::TextColored(LIME, "%s", drawn.label.c_str());
        right(usual.record.empty() ? "never played" : usual.record, SOFT);
        if (!c.goal.empty()) {
            ImGui::TextUnformatted(("> " + c.goal).c_str());
            right(c.gain + (c.difficulty.empty() ? "" : "   " + c.difficulty), METERS[c.meter]);
        }
        ImGui::BeginDisabled(!choosing || song == drawn.game_id);
        if (ImGui::Button("Go")) asked = drawn.game_id;
        ImGui::EndDisabled();
        ImGui::SameLine();
        if (ImGui::Button("Goal")) edit(drawn.game_id, drawn.label);
        if (!choosing) { ImGui::SameLine(); ImGui::TextColored(SOFT, "Go works in song select"); }
    }
}

/** Versões novas. Só instala quando o jogador carrega no botão. */
void updates() {
    using update::State;
    const auto now = update::status();
    const bool busy = now.state == State::checking || now.state == State::working;
    ImGui::Separator();
    if (now.state == State::done) { ImGui::TextColored(LIME, "Version %s is ready.", now.latest.c_str()); ImGui::TextWrapped("Close the game and open it again to use it."); return; }
    if (now.state == State::failed) { ImGui::PushStyleColor(ImGuiCol_Text, WARN); ImGui::TextWrapped("%s", now.problem.c_str()); ImGui::PopStyleColor(); }
    if (now.state == State::working) ImGui::TextUnformatted("Installing...");
    ImGui::BeginDisabled(busy);
    if (!now.latest.empty() && now.state != State::working) {
        ImGui::TextColored(LIME, "Version %s is available.", now.latest.c_str());
        if (ImGui::Button("Update")) update::ask(update::Task::install);
    } else if (now.state != State::working) {
        if (ImGui::Button(now.state == State::checking ? "Checking...###check" : "Check for updates###check")) update::ask(update::Task::check);
        if (now.state == State::current) { ImGui::SameLine(); ImGui::TextColored(SOFT, "You have the latest version"); }
    }
    // Dois toques, para não se voltar atrás sem querer.
    static bool sure = false;
    if (!now.previous.empty() && now.state != State::working) {
        char label[64];
        std::snprintf(label, sizeof(label), sure ? "Yes, go back to %s###back" : "Go back to %s###back", now.previous.c_str());
        if (ImGui::Button(label)) { if (sure) update::ask(update::Task::back); sure = !sure; }
        if (sure) { ImGui::SameLine(); if (ImGui::Button("Cancel")) sure = false; }
    }
    ImGui::EndDisabled();
    if (ImGui::Checkbox("Look for updates when the game starts", &options.updates)) config::save(options);
}

void connection() {
    const auto now = server::status();
    if (!now.error.empty()) { ImGui::TextColored(WARN, "%s", now.error.c_str()); return; }
    ImGui::Text("Code: %s", now.code.c_str());
    ImGui::Text("This PC: http://localhost:%d", now.port);
    if (ImGui::Checkbox("Allow phones on my network", &options.lan)) {
        server::set_lan(options.lan);
        config::save(options);
    }
    if (now.lan) {
        for (const auto& [address, via] : now.addresses) ImGui::TextColored(LIME, "%s: http://%s:%d", via.empty() ? "Phone" : via.c_str(), address.c_str(), now.port);
        if (now.addresses.empty()) ImGui::TextColored(WARN, "No network found");
    }
    ImGui::SliderFloat("Opacity", &options.opacity, 0.3f, 1.0f, "%.2f", ImGuiSliderFlags_NoInput | ImGuiSliderFlags_AlwaysClamp);
    if (ImGui::IsItemDeactivatedAfterEdit()) config::save(options);
    if (ImGui::Checkbox("Show this window when the game starts", &options.open)) config::save(options);
    if (ImGui::Checkbox("Open the app in the browser when the game starts", &options.app)) config::save(options);
    if (ImGui::Checkbox("Tell me when I achieve a goal", &options.notices)) config::save(options);
    updates();
    ImGui::TextColored(SOFT, "%s, plugin %s. Home: show / hide", game, VF_VERSION);
}

int open_tab() {
    if (const char* test = std::getenv("VFCOMPANION_TEST_TAB")) return std::atoi(test);
    return rows.empty() ? 3 : 0;
}

void window(const SPICE_SDK_D3D9_FRAME& frame) {
    const float width = static_cast<float>(frame.width), height = static_cast<float>(frame.height);
    // Uma lista nova pode ter outra ordem.
    static std::vector<server::Row> original;
    const bool changed = server::rows(seen, original);
    if (changed) chosen = -1;
    // Uma lista antiga não traz o número das músicas: vai buscá-lo ao resumo dos mapas.
    static decltype(server::charts()) filled, applied;
    if (const auto all = server::charts(), goals = server::goals(); changed || all != filled || goals != applied) {
        filled = all;
        applied = goals;
        rows = original;
        fill(rows, *all);
        apply(rows, *goals);
    }
    ImGui::SetNextWindowPos(ImVec2(width * 0.02f, height * 0.02f), ImGuiCond_FirstUseEver);
    ImGui::SetNextWindowSize(ImVec2(width * 0.5f, height * 0.4f), ImGuiCond_FirstUseEver);
    ImGui::SetNextWindowSizeConstraints(ImVec2(width * 0.2f, height * 0.06f), ImVec2(width, height));
    ImGui::SetNextWindowBgAlpha(options.opacity);
    if (ImGui::Begin("VF Companion###companion", nullptr, ImGuiWindowFlags_NoCollapse)) {
        travel();
        // Na primeira vez abre onde está o código; depois, no mapa atual.
        static int first = open_tab();
        const auto tab = [](const char* name, int number, void (*content)()) {
            if (!ImGui::BeginTabItem(name, nullptr, first == number ? ImGuiTabItemFlags_SetSelected : 0)) return;
            if (first == number) first = -1;
            ImGui::Spacing();
            content();
            ImGui::EndTabItem();
        };
        if (editing.game_id) editor();
        else if (ImGui::BeginTabBar("tabs")) {
            tab("Current map", 0, current);
            tab("Session", 1, session);
            tab("Random", 2, random_map);
            tab(update::status().state == update::State::available ? "Settings (update)###settings" : "Settings###settings", 3, connection);
            ImGui::EndTabBar();
        }
    }
    ImGui::End();
}

/** Objetivos cumpridos no ecrã, e quanto tempo falta a cada grupo. */
std::vector<server::Notice> told;
float tell_left = 0;
constexpr float TELL_SECONDS = 10;

/** Só na escolha de músicas, para nunca tapar uma música. O tempo pára enquanto se joga. */
bool telling(float elapsed) {
    if (told.empty() && choosing) {
        told = server::take_notices();
        tell_left = TELL_SECONDS;
        if (!options.notices) told.clear();
    }
    if (told.empty() || !choosing) return false;
    tell_left -= elapsed;
    if (tell_left <= 0) told.clear();
    return !told.empty();
}

/** Em cima, à direita: a janela abre à esquerda. Não recebe o rato. */
void notice(const SPICE_SDK_D3D9_FRAME& frame) {
    const float width = static_cast<float>(frame.width);
    ImGui::SetNextWindowPos(ImVec2(width * 0.98f, frame.height * 0.02f), ImGuiCond_Always, ImVec2(1, 0));
    ImGui::SetNextWindowBgAlpha(0.95f);
    if (ImGui::Begin("###notice", nullptr, ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_NoInputs | ImGuiWindowFlags_NoNav
        | ImGuiWindowFlags_NoSavedSettings | ImGuiWindowFlags_NoFocusOnAppearing | ImGuiWindowFlags_AlwaysAutoResize)) {
        ImGui::PushTextWrapPos(width * 0.42f);
        ImGui::TextColored(LIME, told.size() == 1 ? "Goal achieved!" : "Goals achieved!");
        for (const auto& n : told) {
            ImGui::Spacing();
            ImGui::TextWrapped("%s", n.title.c_str());
            ImGui::TextColored(SOFT, "%s", n.label.c_str());
            ImGui::SameLine();
            ImGui::TextUnformatted(n.result.c_str());
            if (!n.gain.empty()) { ImGui::SameLine(); ImGui::TextColored(LIME, "%s", n.gain.c_str()); }
        }
        ImGui::PopTextWrapPos();
    }
    ImGui::End();
}

void draw(const SPICE_SDK_D3D9_FRAME& frame) {
    follow();
    const auto now = Clock::now();
    const float elapsed = std::chrono::duration<float>(now - last).count();
    last = now;

    const auto hwnd = static_cast<HWND>(frame.window);
    const bool pressed = in_front(hwnd) && down(TOGGLE_KEY);
    if (pressed && !key_was_down) visible = !visible;
    key_was_down = pressed;
    if (!backend) return;
    const bool tell = telling(elapsed);
    if (!visible && !tell) return;

    auto& io = ImGui::GetIO();
    io.DisplaySize = ImVec2(static_cast<float>(frame.width), static_cast<float>(frame.height));
    io.DeltaTime = elapsed > 0 ? elapsed : 1.0f / 60;
    ImGui::GetStyle().FontScaleMain = 1.6f * frame.width / BASE_WIDTH;
    if (visible) mouse(hwnd, frame);
    else {
        // Só com o aviso no ecrã, o rato e a roda continuam a ser do jogo.
        io.AddMousePosEvent(-FLT_MAX, -FLT_MAX);
        io.AddMouseButtonEvent(0, false);
        io.MouseDrawCursor = false;
        over = false;
    }
    ImGui_ImplDX9_NewFrame();
    ImGui::NewFrame();
    if (visible) window(frame);
    if (tell) notice(frame);
    ImGui::Render();
    ImGui_ImplDX9_RenderDrawData(ImGui::GetDrawData());
}
}

void set_buttons(Buttons given) { buttons = given; }

void release() {
    if (jumping) jump::clear();
    jumping = 0;
    picker.stop();
    hold(pick::Key::none);
}

void set_log(void (*log)(const char* text)) { write_log = log; }



void set_game(const char* model, const char* ext) { std::snprintf(game, sizeof(game), "%.3s %.10s", model, ext); }

void __cdecl on_event(SPICE_SDK_D3D9_EVENT event, const SPICE_SDK_D3D9_FRAME* frame, void*) {
    // Cada DLL tem o seu ImGui, mas repõe-se o contexto na mesma para não depender disso.
    auto* previous = ImGui::GetCurrentContext();
    if (event == SPICE_SDK_D3D9_READY && !context) {
        context = ImGui::CreateContext();
        ImGui::SetCurrentContext(context);
        options = config::load();
        // Guarda a posição e o tamanho da janela.
        const auto path = (config::folder() / L"window.ini").u8string();
        window_file.assign(path.begin(), path.end());
        // Na primeira vez abre sozinha, para se encontrar o código.
        visible = options.open || std::getenv("VFCOMPANION_TEST_TAB") || !std::filesystem::exists(config::folder() / L"window.ini");
        ImGui::GetIO().IniFilename = window_file.c_str();
        ImGui::GetIO().LogFilename = nullptr;
        // Um erro da janela fica no log, e não por cima do jogo.
        ImGui::GetIO().ConfigErrorRecoveryEnableTooltip = false;
        style();
        fonts();
        backend = ImGui_ImplDX9_Init(static_cast<IDirect3DDevice9*>(frame->device));
    }
    if (context) {
        ImGui::SetCurrentContext(context);
        switch (event) {
        case SPICE_SDK_D3D9_READY:
            last = Clock::now();
            listen_wheel(static_cast<HWND>(frame->window));
            // Um módulo que ainda não estivesse carregado à entrada.
            watch::install();
            if (!jump::ready() && write_log) write_log(jump::prepare() ? "direct jump ready" : "direct jump off: unknown game version");
            if (backend) ImGui_ImplDX9_CreateDeviceObjects();
            break;
        case SPICE_SDK_D3D9_DRAW:
            draw(*frame);
            break;
        case SPICE_SDK_D3D9_INVALIDATE:
            // Enquanto não se desenha, ninguém largava o knob.
            release();
            if (backend) ImGui_ImplDX9_InvalidateDeviceObjects();
            break;
        case SPICE_SDK_D3D9_DESTROY:
            release();
            stop_wheel();
            if (backend) ImGui_ImplDX9_Shutdown();
            ImGui::DestroyContext(context);
            if (previous == context) previous = nullptr;
            context = nullptr;
            backend = false;
            break;
        }
    }
    ImGui::SetCurrentContext(previous);
}
}

void window_problem(const char* what) {
    // Só o primeiro: pode repetir-se em todas as imagens.
    static std::atomic_bool told = false;
    if (told.exchange(true) || !overlay::write_log) return;
    char line[160];
    std::snprintf(line, sizeof(line), "window problem: %.130s", what);
    overlay::write_log(line);
}
