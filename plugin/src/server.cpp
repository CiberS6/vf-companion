#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>
#include <iphlpapi.h>

#include "server.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <ctime>
#include <mutex>
#include <set>
#include <string_view>
#include <thread>
#include <utility>

#include "config.h"
#include "goal.h"
#include "launch.h"
#include "overlay.h"
#include "steps.h"
#include "update.h"

namespace server {
namespace {
using Clock = std::chrono::steady_clock;
constexpr size_t MAX_HEAD = 8 * 1024, MAX_BODY = 4 * 1024 * 1024, MAX_SESSION = 128 * 1024, MAX_FILE = 32 * 1024 * 1024;
constexpr size_t MAX_CLIENTS = 24, MAX_ROWS = 200, MAX_PLAYS = 200;
constexpr int MAX_WRONG = 5;
constexpr auto APP_WAIT = std::chrono::seconds(12);
constexpr auto LOCKED_FOR = std::chrono::seconds(30);

std::mutex lock;  // protege tudo até "clients"
std::string token, code, body_text, problem;
/** 0 = ainda não há sessão. Começa na hora de arranque, para nunca repetir um número de outra vez que o jogo abriu. */
unsigned revision = 0;
std::vector<Row> parsed;
/** Muda quando as linhas mudam: com uma sessão nova ou com um mapa jogado. */
unsigned shown = 0;
std::vector<Play> plays;
/** Favoritos, escondidos e partes marcadas, tal como a app os enviou, e o que se mostra. */
std::string notes_text;
std::shared_ptr<const notes::Notes> note_book = std::make_shared<notes::Notes>();
unsigned notes_revision = 0;
std::vector<std::pair<std::string, std::string>> addresses;
int wrong = 0;
std::shared_ptr<const book::Book> chart_book = std::make_shared<book::Book>();
/** Quem enviou o resumo e quando, para a app saber se tem de o enviar outra vez. */
std::string book_name;
std::shared_ptr<const book::Last> newest = std::make_shared<book::Last>();
/** Objetivos escolhidos: o texto tal como a app o enviou, e o que se mostra. */
std::string goals_text;
std::shared_ptr<const book::Book> goal_book = std::make_shared<book::Book>();
unsigned goals_revision = 0;
/** Escolhas feitas na janela que a app ainda não recebeu. */
struct Edit { int game_id = 0; std::string label; int score = 0, lamp = 0; long long at = 0; };
std::vector<Edit> edits;
double fiftieth = -1;
int now_id = 0, now_slot = 0;
unsigned now_revision = 0;
int pick_state = 0, pick_id = 0;
/** Pedido da app ainda por atender, ou -1. */
int wanted = -1;
Clock::time_point locked_until;
std::set<SOCKET> clients;

std::atomic_bool stopping = false, want_lan = false, is_lan = false, is_running = false;
/** Já há uma página da app aberta neste PC. */
std::atomic_bool app_here = false;
bool open_app = false;
/** Hora a que o jogo abriu, em milissegundos: a app importa os scores uma vez por cada. */
long long started_at = 0;
/** Objetivos cumpridos por avisar, e os que já se receberam: dois separadores ou aparelhos dizem o mesmo. */
std::vector<Notice> notices;
std::set<std::string> noticed;
constexpr size_t MAX_NOTICES = 5, MAX_NOTICED = 500;
/** O que a app diz da importação de scores, e até quando vale. */
std::string status_text;
std::chrono::steady_clock::time_point status_until{};
int port_number = 0;
/** Nunca é destruída: se o jogo fechar sem avisar o plugin, uma std::thread por juntar fechava o programa com erro. */
std::thread& listener = *new std::thread;

struct Request { std::string method, path, query, token, host, etag, body; bool gzip = false; };
struct Reply { int status = 200; std::string type = "text/plain; charset=utf-8", body; bool keep = false; bool zipped = false; std::string etag = {}; };

std::string random_text(size_t length, std::string_view letters) {
    std::string out;
    while (out.size() < length) {
        unsigned char byte = 0;
        if (BCryptGenRandom(nullptr, &byte, 1, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return {};
        // Deita fora o que sobra, para todas as letras terem a mesma hipótese.
        if (byte < 256 / letters.size() * letters.size()) out += letters[byte % letters.size()];
    }
    return out;
}
std::string new_code() {
    if (const char* fixed = std::getenv("VFCOMPANION_TEST_CODE")) return fixed;
    return random_text(6, "0123456789");
}
bool same(const std::string& a, const std::string& b) {
    if (a.empty() || a.size() != b.size()) return false;
    unsigned char off = 0;
    for (size_t i = 0; i < a.size(); i++) off |= static_cast<unsigned char>(a[i] ^ b[i]);
    return off == 0;
}
std::string lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(c >= 'A' && c <= 'Z' ? c + 32 : c); });
    return s;
}

constexpr uint32_t ip(uint32_t a, uint32_t b, uint32_t c, uint32_t d) { return a << 24 | b << 16 | c << 8 | d; }
/** Redes de casa. Deixa de fora as VPN de jogos (Radmin usa 26.x, Hamachi 25.x), onde há desconhecidos. */
constexpr bool home_network(uint32_t at) {
    return at >> 24 == 10 || at >> 20 == (172 << 4 | 1) || at >> 16 == (192 << 8 | 168);
}
static_assert(home_network(ip(192, 168, 1, 128)) && home_network(ip(10, 0, 0, 5)) && home_network(ip(172, 16, 0, 1)) && home_network(ip(172, 31, 9, 9)));
static_assert(!home_network(ip(26, 1, 2, 3)) && !home_network(ip(25, 1, 2, 3)) && !home_network(ip(172, 32, 0, 1)) && !home_network(ip(192, 169, 0, 1)) && !home_network(ip(8, 8, 8, 8)));

/** Ligação direta ao telemóvel, pelo nome que o Windows dá à placa; "" numa rede normal. */
std::string direct_link(const wchar_t* description) {
    const std::wstring_view name = description ? description : L"";
    if (name.find(L"Wi-Fi Direct") != name.npos) return "PC hotspot";
    for (const auto* usb : {L"NDIS", L"Ncm", L"NCM", L"Apple Mobile"}) if (name.find(usb) != name.npos) return "USB cable";
    return "";
}

/** Endereços deste PC em redes com saída (cabo ou Wi-Fi) e em ligações diretas ao telemóvel, para mostrar na janela. */
std::vector<std::pair<std::string, std::string>> find_addresses() {
    std::vector<std::pair<std::string, std::string>> out;
    ULONG size = 32 * 1024;
    std::vector<char> memory(size);
    auto* first = reinterpret_cast<IP_ADAPTER_ADDRESSES*>(memory.data());
    ULONG result = GetAdaptersAddresses(AF_INET, GAA_FLAG_INCLUDE_GATEWAYS, nullptr, first, &size);
    if (result == ERROR_BUFFER_OVERFLOW) {
        memory.resize(size);
        first = reinterpret_cast<IP_ADAPTER_ADDRESSES*>(memory.data());
        result = GetAdaptersAddresses(AF_INET, GAA_FLAG_INCLUDE_GATEWAYS, nullptr, first, &size);
    }
    if (result != NO_ERROR) return out;
    for (auto* a = first; a; a = a->Next) {
        const auto direct = direct_link(a->Description);
        // O hotspot do PC não tem saída própria: é ele a saída do telemóvel.
        if (a->OperStatus != IfOperStatusUp || (direct.empty() && !a->FirstGatewayAddress) || (a->IfType != IF_TYPE_ETHERNET_CSMACD && a->IfType != IF_TYPE_IEEE80211)) continue;
        for (auto* u = a->FirstUnicastAddress; u && out.size() < 4; u = u->Next) {
            const auto& address = reinterpret_cast<sockaddr_in*>(u->Address.lpSockaddr)->sin_addr;
            if (!home_network(ntohl(address.s_addr))) continue;
            char text[INET_ADDRSTRLEN]{};
            inet_ntop(AF_INET, &address, text, sizeof(text));
            // As ligações diretas primeiro: são as mais rápidas.
            out.insert(direct.empty() ? out.end() : out.begin(), {text, direct});
        }
    }
    return out;
}

/** Só um endereço IP ou localhost: impede uma página da Internet de chegar aqui com um nome falso. */
bool good_host(const std::string& host) {
    const auto name = host.substr(0, host.find(':'));
    return name == "localhost" || (!name.empty() && name.find_first_not_of("0123456789.") == std::string::npos);
}

const char* type_of(const std::string& path) {
    const auto dot = path.rfind('.');
    const auto ext = dot == std::string::npos ? "" : path.substr(dot);
    if (ext == ".html") return "text/html; charset=utf-8";
    if (ext == ".js") return "text/javascript; charset=utf-8";
    if (ext == ".css") return "text/css; charset=utf-8";
    if (ext == ".json") return "application/json; charset=utf-8";
    if (ext == ".webmanifest") return "application/manifest+json";
    if (ext == ".png") return "image/png";
    if (ext == ".svg") return "image/svg+xml";
    if (ext == ".woff2") return "font/woff2";
    return "application/octet-stream";
}

Reply site_file(const Request& r) {
    std::string path = r.path;
    // "/last" é a mesma página: diz à app que abra o último jogador.
    if (path == "/" || path == "/last") path = "/index.html";
    const bool plain = path.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-/") == std::string::npos;
    if (!plain || path.find("..") != std::string::npos || path.find("//") != std::string::npos) return {404, "text/plain", "not found"};
    const auto file = config::folder() / L"site" / std::filesystem::path(path.substr(1));
    std::error_code error;
    if (!std::filesystem::is_regular_file(file, error)) {
        return {404, "text/plain; charset=utf-8", path == "/index.html" ? "The vfcompanion/site folder is missing." : "not found"};
    }
    // Os ficheiros de assets têm o conteúdo no nome; os outros têm de ser sempre os atuais, mas só se enviam se mudaram.
    Reply out{200, type_of(path), "", path.starts_with("/assets/")};
    out.etag = "\"" + std::to_string(std::filesystem::file_size(file, error)) + "-" + std::to_string(static_cast<long long>(std::filesystem::last_write_time(file, error).time_since_epoch().count())) + "\"";
    if (r.etag.find(out.etag) != std::string::npos) { out.status = 304; return out; }
    auto small = file;
    small += L".gz";
    out.zipped = r.gzip && std::filesystem::is_regular_file(small, error);
    out.body = config::read_file(out.zipped ? small : file, MAX_FILE);
    return out;
}

Reply pair(const std::string& typed) {
    std::lock_guard hold(lock);
    const auto now = Clock::now();
    if (now < locked_until) return {429, "text/plain", "wait"};
    if (same(typed, code)) { wrong = 0; return {200, "text/plain", token}; }
    if (++wrong >= MAX_WRONG) {
        wrong = 0;
        locked_until = now + LOCKED_FOR;
        code = new_code();
    }
    return {403, "text/plain", "wrong code"};
}

std::string plays_text() {
    std::string out;
    for (const auto& p : plays) out += std::to_string(p.game_id) + "\t" + std::to_string(p.slot) + "\t" + std::to_string(p.at) + "\n";
    return out;
}
std::vector<Play> parse_plays(const std::string& body) {
    std::vector<Play> out;
    for (size_t at = 0; at < body.size() && out.size() < MAX_PLAYS;) {
        const auto end = std::min(body.find('\n', at), body.size());
        const auto cell = book::cells(body.substr(at, end - at));
        at = end + 1;
        if (cell.size() == 3) out.push_back({std::atoi(cell[0].c_str()), std::atoi(cell[1].c_str()), std::atoll(cell[2].c_str())});
    }
    return out;
}

/** Refaz as linhas da sessão. A linha "A", no fim, diz a partir de quando contam os mapas jogados. Com o cadeado fechado. */
void rebuild_rows() {
    parsed = parse_rows(body_text);
    if (const auto at = body_text.rfind("\nA\t"); at != std::string::npos) overlay::mark(parsed, plays, std::atoll(body_text.c_str() + at + 3));
    shown++;
}

std::string edits_text() {
    std::string out;
    for (const auto& e : edits) {
        out += "\nE\t" + std::to_string(e.game_id) + "\t" + e.label + "\t" + std::to_string(e.score) + "\t" + goal::LAMPS[static_cast<size_t>(e.lamp)] + "\t" + std::to_string(e.at);
    }
    return out;
}
std::vector<Edit> parse_edits(const std::string& body) {
    std::vector<Edit> out;
    for (size_t at = 0; at < body.size() && out.size() < MAX_ROWS;) {
        const auto end = std::min(body.find('\n', at), body.size());
        const auto cell = book::cells(body.substr(at, end - at));
        at = end + 1;
        if (cell.size() != 6 || cell[0] != "E") continue;
        out.push_back({std::atoi(cell[1].c_str()), cell[2], std::clamp(std::atoi(cell[3].c_str()), 0, goal::MAX_SCORE), goal::read(cell[4]).lamp, std::atoll(cell[5].c_str())});
    }
    return out;
}

/** Refaz o que se mostra: os objetivos da app e, por cima, as escolhas que ela ainda não recebeu. Com o cadeado fechado. */
void rebuild_goals() {
    auto next = book::parse(goals_text);
    for (const auto& e : edits) {
        auto& song = next[e.game_id];
        std::erase_if(song.charts, [&](const book::Chart& c) { return c.label == e.label; });
        if (!e.score) continue;
        const goal::Target target{e.score, e.lamp};
        goal::Target record;
        if (const auto known = chart_book->find(e.game_id); known != chart_book->end()) {
            for (const auto& c : known->second.charts) if (c.label == e.label) record = goal::read(c.record);
        }
        if (goal::done(target, record)) continue;
        book::Chart c;
        c.label = e.label;
        if (record.score) c.record = goal::text(record);
        c.goal = goal::text({std::max(target.score, record.score), std::max(target.lamp, record.lamp)});
        if (fiftieth >= 0) c.gain = goal::gain_text(goal::gain(goal::level_of(e.label), target, record, fiftieth));
        song.charts.push_back(std::move(c));
    }
    goal_book = std::make_shared<const book::Book>(std::move(next));
}

/** Primeira linha do resumo: o nome desta versão dele. */
std::string first_line(const std::string& text) { return text.substr(0, std::min(text.find('\n'), size_t{200})); }

Reply put_charts(const Request& r) {
    // Fora do cadeado: são milhares de linhas e o jogo também o usa.
    auto next = std::make_shared<const book::Book>(book::parse(r.body));
    config::write_file(config::folder() / L"charts.txt", r.body);
    std::lock_guard hold(lock);
    const auto player = [](const std::string& name) { return name.substr(0, name.find('|')); };
    const auto name = first_line(r.body);
    // As escolhas por entregar são do jogador anterior: não passam para outro.
    if (!edits.empty() && player(name) != player(book_name)) {
        edits.clear();
        config::write_file(config::folder() / L"goal-edits.txt", "");
        goals_revision++;
    }
    // As anotações também: os aparelhos do outro jogador continuam a tê-las.
    if (!notes_text.empty() && !book_name.empty() && player(name) != player(book_name)) {
        notes_text.clear();
        note_book = std::make_shared<notes::Notes>();
        notes_revision++;
        config::write_file(config::folder() / L"notes.txt", "");
    }
    chart_book = std::move(next);
    book_name = name;
    fiftieth = book::floor_of(r.body);
    newest = std::make_shared<const book::Last>(book::last_of(r.body));
    rebuild_goals();
    now_revision++;
    return {200, "text/plain", "ok"};
}

Reply now(const Request& r) {
    std::lock_guard hold(lock);
    const auto rev = std::to_string(now_revision);
    if (r.query == "rev=" + rev) return {204, "text/plain", ""};
    return {200, "text/plain; charset=utf-8", rev + "\n" + std::to_string(now_id) + "\n" + std::to_string(now_slot) + "\n" + book_name
        + "\n" + std::to_string(pick_state) + "\n" + std::to_string(pick_id) + "\n" + std::to_string(goals_revision)
        + "\n" + std::to_string(notes_revision) + "\n" + std::to_string(plays.empty() ? 0 : plays.back().at) + "\n" + std::to_string(started_at)};
}

Reply notes_of(const Request& r) {
    std::lock_guard hold(lock);
    if (r.method == "GET") return {200, "text/plain; charset=utf-8", std::to_string(notes_revision) + "\n" + notes_text.substr(0, notes_text.find('\n'))};
    if (r.query != "rev=" + std::to_string(notes_revision)) return {409, "text/plain", "changed"};
    notes_text = r.body;
    note_book = std::make_shared<const notes::Notes>(notes::parse(notes_text));
    notes_revision++;
    now_revision++;
    config::write_file(config::folder() / L"notes.txt", notes_text);
    return {200, "text/plain", std::to_string(notes_revision)};
}

Reply plays_of() {
    std::lock_guard hold(lock);
    return {200, "text/plain", plays_text()};
}

Reply put_pick(const Request& r) {
    if (r.body.empty() || r.body.size() > 5 || r.body.find_first_not_of("0123456789") != std::string::npos) return {400, "text/plain", "bad song"};
    std::lock_guard hold(lock);
    wanted = std::atoi(r.body.c_str());
    return {200, "text/plain", "ok"};
}

Reply goals_of(const Request& r) {
    if (r.method == "GET") {
        std::lock_guard hold(lock);
        return {200, "text/plain; charset=utf-8", std::to_string(goals_revision) + "\n" + goals_text.substr(0, goals_text.find('\n')) + edits_text()};
    }
    std::lock_guard hold(lock);
    // Como na sessão: quem perdeu volta a ler antes de escrever. "edits": já juntou as escolhas feitas na janela.
    const auto rev = "rev=" + std::to_string(goals_revision);
    const bool merged = r.query == rev + "&edits";
    if (r.query != rev && !merged) return {409, "text/plain", "changed"};
    goals_text = r.body;
    if (merged && !edits.empty()) {
        edits.clear();
        config::write_file(config::folder() / L"goal-edits.txt", "");
    }
    rebuild_goals();
    goals_revision++;
    now_revision++;
    config::write_file(config::folder() / L"goals.txt", goals_text);
    return {200, "text/plain", std::to_string(goals_revision)};
}

Reply session(const Request& r) {
    std::lock_guard hold(lock);
    const unsigned seen = static_cast<unsigned>(std::strtoul(r.query.starts_with("rev=") ? r.query.c_str() + 4 : "0", nullptr, 10));
    if (r.method == "GET") {
        if (seen == revision && revision) return {204, "text/plain", ""};
        return {200, "text/plain; charset=utf-8", std::to_string(revision) + "\n" + body_text};
    }
    if (r.body.size() > MAX_SESSION) return {413, "text/plain", "too big"};
    // Outro aparelho mudou a lista entretanto: quem perdeu volta a ler antes de escrever.
    if (seen != revision) return {409, "text/plain", "changed"};
    body_text = r.body;
    revision++;
    rebuild_rows();
    config::write_file(config::folder() / L"session.txt", body_text);
    return {200, "text/plain", std::to_string(revision)};
}

Reply updates(const Request& r) {
    if (r.method == "GET") return {200, "application/json", update::json()};
    const auto task = r.body == "check" ? update::Task::check : r.body == "install" ? update::Task::install : r.body == "back" ? update::Task::back : update::Task::none;
    if (task == update::Task::none) return {400, "text/plain", "bad task"};
    update::ask(task);
    return {200, "text/plain", "ok"};
}

/** "<segundos>\n<texto>": sem mais notícias da app, deixa de se mostrar ao fim desse tempo. */
Reply put_status(const Request& r) {
    const auto cut = r.body.find('\n');
    if (cut == std::string::npos || r.body.size() > 500) return {400, "text/plain", "bad status"};
    const long seconds = std::clamp(std::strtol(r.body.c_str(), nullptr, 10), 0L, 24L * 3600);
    std::lock_guard hold(lock);
    status_text = r.body.substr(cut + 1);
    status_until = std::chrono::steady_clock::now() + std::chrono::seconds(seconds);
    return {200, "text/plain", "ok"};
}

/** Uma linha por campo: id, música, dificuldade, objetivo e ganho. */
Reply put_notice(const Request& r) {
    if (r.body.size() > 1000) return {413, "text/plain", "too big"};
    std::vector<std::string> line;
    for (size_t at = 0; at <= r.body.size();) {
        const auto end = std::min(r.body.find('\n', at), r.body.size());
        line.push_back(r.body.substr(at, end - at));
        at = end + 1;
    }
    if (line.size() != 5 || line[0].empty() || line[1].empty()) return {400, "text/plain", "bad notice"};
    std::lock_guard hold(lock);
    if (noticed.size() >= MAX_NOTICED) noticed.clear();
    if (noticed.insert(line[0]).second && notices.size() < MAX_NOTICES) notices.push_back({line[1], line[2], line[3], line[4]});
    return {200, "text/plain", "ok"};
}

Reply answer(const Request& r) {
    if (!good_host(r.host)) return {403, "text/plain", "bad host"};
    if (r.path == "/companion/info" && r.method == "GET") return {200, "application/json", "{\"name\":\"vfcompanion\",\"version\":\"" VF_VERSION "\"}"};
    if (r.path == "/companion/pair" && r.method == "POST") return pair(r.body);
    const bool get = r.method == "GET", put = r.method == "PUT";
    if (((r.path == "/companion/session" || r.path == "/companion/goals" || r.path == "/companion/notes" || r.path == "/companion/update") && (get || put)) || ((r.path == "/companion/now" || r.path == "/companion/plays") && get) || ((r.path == "/companion/charts" || r.path == "/companion/pick" || r.path == "/companion/status" || r.path == "/companion/notice") && put)) {
        { std::lock_guard hold(lock); if (!same(r.token, token)) return {401, "text/plain", "pair first"}; }
        if (r.host.starts_with("localhost") || r.host.starts_with("127.")) app_here = true;
        if (r.path == "/companion/notes") return notes_of(r);
        if (r.path == "/companion/update") return updates(r);
        if (r.path == "/companion/plays") return plays_of();
        if (r.path == "/companion/status") return put_status(r);
        if (r.path == "/companion/notice") return put_notice(r);
        return r.path == "/companion/session" ? session(r) : r.path == "/companion/goals" ? goals_of(r) : r.path == "/companion/now" ? now(r) : r.path == "/companion/pick" ? put_pick(r) : put_charts(r);
    }
    if (r.path.starts_with("/companion")) return {404, "text/plain", "not found"};
    if (r.method != "GET") return {405, "text/plain", "method not allowed"};
    return site_file(r);
}

/** Lê um pedido. Devolve 0, ou o erro a responder (-1: fechar sem resposta). */
int read_request(SOCKET s, Request& r) {
    std::string data;
    char part[4096];
    size_t end;
    // Limite para o pedido todo, para um cliente lento não ocupar um lugar.
    auto deadline = Clock::now() + std::chrono::seconds(8);
    while ((end = data.find("\r\n\r\n")) == std::string::npos) {
        if (data.size() > MAX_HEAD) return 431;
        const int n = recv(s, part, sizeof(part), 0);
        if (n <= 0 || Clock::now() > deadline) return -1;
        data.append(part, static_cast<size_t>(n));
    }
    const std::string head = data.substr(0, end);
    const auto line = head.substr(0, head.find("\r\n"));
    const auto a = line.find(' '), b = line.rfind(' ');
    if (a == std::string::npos || b <= a) return 400;
    r.method = line.substr(0, a);
    r.path = line.substr(a + 1, b - a - 1);
    if (const auto q = r.path.find('?'); q != std::string::npos) { r.query = r.path.substr(q + 1); r.path.resize(q); }
    size_t length = 0;
    for (size_t at = line.size(); at < head.size();) {
        at += 2;
        const auto stop = std::min(head.find("\r\n", at), head.size());
        const auto colon = head.find(':', at);
        if (colon < stop) {
            const auto name = lower(head.substr(at, colon - at));
            const auto from = head.find_first_not_of(' ', colon + 1);
            const auto value = from < stop ? head.substr(from, stop - from) : "";
            if (name == "content-length") length = std::strtoull(value.c_str(), nullptr, 10);
            if (name == "transfer-encoding") return 411;
            if (name == "x-companion-token") r.token = value;
            if (name == "host") r.host = lower(value);
            if (name == "if-none-match") r.etag = value;
            if (name == "accept-encoding") r.gzip = lower(value).find("gzip") != std::string::npos;
        }
        at = stop;
    }
    if (length > MAX_BODY) return 413;
    if (length > MAX_SESSION) {
        std::lock_guard hold(lock);
        if (!same(r.token, token)) return 401;
    }
    // Num Wi-Fi fraco, enviar o resumo dos mapas pode demorar.
    if (length > MAX_SESSION) deadline += std::chrono::seconds(60);
    r.body = data.substr(end + 4);
    while (r.body.size() < length) {
        const int n = recv(s, part, sizeof(part), 0);
        if (n <= 0 || Clock::now() > deadline) return -1;
        r.body.append(part, static_cast<size_t>(n));
    }
    r.body.resize(length);
    return 0;
}

void serve(SOCKET s) {
    try {
        Request r;
        const int error = read_request(s, r);
        if (error >= 0) {
            const Reply reply = error ? Reply{error, "text/plain", "bad request"} : answer(r);
            std::string out = "HTTP/1.1 " + std::to_string(reply.status) + " -\r\nContent-Type: " + reply.type
                + "\r\nContent-Length: " + std::to_string(reply.body.size())
                + "\r\nCache-Control: " + (reply.keep ? "max-age=31536000, immutable" : reply.etag.empty() ? "no-store" : "no-cache")
                + (reply.etag.empty() ? "" : "\r\nVary: Accept-Encoding\r\nETag: " + reply.etag) + (reply.zipped ? "\r\nContent-Encoding: gzip" : "")
                + "\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n" + reply.body;
            for (size_t sent = 0; sent < out.size();) {
                const int n = send(s, out.data() + sent, static_cast<int>(std::min<size_t>(out.size() - sent, 1 << 16)), 0);
                if (n <= 0) break;
                sent += static_cast<size_t>(n);
            }
            shutdown(s, SD_SEND);
            char rest[512];
            while (recv(s, rest, sizeof(rest), 0) > 0) {}
        }
    } catch (...) { /* sem memória: fecha só esta ligação */ }
    std::lock_guard hold(lock);
    clients.erase(s);
    closesocket(s);
}

SOCKET open_socket(bool lan) {
    const SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return s;
    const BOOL yes = TRUE;
    setsockopt(s, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, reinterpret_cast<const char*>(&yes), sizeof(yes));
    sockaddr_in at{};
    at.sin_family = AF_INET;
    at.sin_port = htons(static_cast<u_short>(port_number));
    at.sin_addr.s_addr = htonl(lan ? INADDR_ANY : INADDR_LOOPBACK);
    if (bind(s, reinterpret_cast<sockaddr*>(&at), sizeof(at)) != 0 || listen(s, 16) != 0) { closesocket(s); return INVALID_SOCKET; }
    return s;
}

void listen_loop() {
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    SOCKET s = INVALID_SOCKET;
    auto looked = Clock::now();
    const auto began = looked;
    int launched = 0;
    while (!stopping) {
        // Uma página que tenha ficado aberta procura o jogo de 5 em 5 segundos: assim não se abre outra.
        if (open_app && is_running && !launched && Clock::now() - began > APP_WAIT) { launched = 1; if (!app_here) launch::app(port_number); }
        if (launched == 1 && Clock::now() - began > APP_WAIT + std::chrono::seconds(10)) { launched = 2; launch::done(); }
        // O cabo ou o hotspot podem ser ligados a meio.
        if (is_lan && is_running && Clock::now() - looked > std::chrono::seconds(3)) {
            auto found = find_addresses();
            looked = Clock::now();
            std::lock_guard hold(lock);
            addresses = std::move(found);
        }
        if (s == INVALID_SOCKET || is_lan != want_lan) {
            if (s != INVALID_SOCKET) closesocket(s);
            const bool lan = want_lan;
            s = open_socket(lan);
            is_lan = lan;
            is_running = s != INVALID_SOCKET;
            auto found = lan ? find_addresses() : decltype(addresses){};
            {
                std::lock_guard hold(lock);
                problem = is_running ? "" : "Port " + std::to_string(port_number) + " is in use";
                addresses = std::move(found);
            }
            if (s == INVALID_SOCKET) { for (int i = 0; i < 20 && !stopping; i++) Sleep(100); continue; }
        }
        fd_set ready;
        FD_ZERO(&ready);
        FD_SET(s, &ready);
        timeval wait{0, 200000};
        if (select(0, &ready, nullptr, nullptr, &wait) <= 0) continue;
        sockaddr_in from{};
        int from_size = sizeof(from);
        const SOCKET client = accept(s, reinterpret_cast<sockaddr*>(&from), &from_size);
        if (client == INVALID_SOCKET) continue;
        const uint32_t caller = ntohl(from.sin_addr.s_addr);
        if (caller >> 24 != 127 && !home_network(caller)) { closesocket(client); continue; }
        const DWORD limit = 5000;
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&limit), sizeof(limit));
        setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&limit), sizeof(limit));
        std::lock_guard hold(lock);
        if (clients.size() >= MAX_CLIENTS) { closesocket(client); continue; }
        clients.insert(client);
        try { std::thread(serve, client).detach(); } catch (...) { clients.erase(client); closesocket(client); }
    }
    if (s != INVALID_SOCKET) closesocket(s);
    is_running = false;
}
}

std::vector<Row> parse_rows(const std::string& body) {
    std::vector<Row> out;
    // A primeira linha é o estado da app; o jogo só precisa das seguintes.
    for (size_t at = body.find('\n'); at != std::string::npos && out.size() < MAX_ROWS;) {
        const auto from = at + 1;
        at = body.find('\n', from);
        const auto line = body.substr(from, at == std::string::npos ? std::string::npos : at - from);
        const auto cell = book::cells(line);
        if (cell.size() == 2 && (cell[0] == "S" || cell[0] == "P")) {
            Row r;
            r.kind = cell[0][0];
            r.text = cell[1];
            out.push_back(std::move(r));
        }
        if ((cell.size() == 7 || cell.size() == 8) && cell[0] == "I") {
            out.push_back({'I', cell[1] == "1", std::clamp(std::atoi(cell[2].c_str()), 0, 5), cell[3], cell[4], cell[5], cell[6], cell.size() == 8 ? std::atoi(cell[7].c_str()) : 0});
        }
    }
    return out;
}

void start(int port, bool lan, bool with_app) {
    WSADATA data;
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) { problem = "No network"; return; }
    port_number = port;
    want_lan = lan;
    open_app = with_app;
    started_at = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    const auto file = config::folder() / L"token.txt";
    token = config::read_file(file, 200);
    if (token.size() != 40) {
        token = random_text(40, "abcdefghijklmnopqrstuvwxyz0123456789");
        config::write_file(file, token);
    }
    code = new_code();
    now_revision = static_cast<unsigned>(std::time(nullptr));
    if (const auto text = config::read_file(config::folder() / L"charts.txt", MAX_BODY); !text.empty()) {
        chart_book = std::make_shared<const book::Book>(book::parse(text));
        book_name = first_line(text);
        fiftieth = book::floor_of(text);
        newest = std::make_shared<const book::Last>(book::last_of(text));
    }
    goals_text = config::read_file(config::folder() / L"goals.txt", MAX_BODY);
    edits = parse_edits(config::read_file(config::folder() / L"goal-edits.txt", MAX_SESSION));
    rebuild_goals();
    // Nunca é 0: é assim que a app sabe que este plugin guarda objetivos.
    goals_revision = static_cast<unsigned>(std::time(nullptr));
    body_text = config::read_file(config::folder() / L"session.txt", MAX_SESSION);
    plays = parse_plays(config::read_file(config::folder() / L"plays.txt", MAX_SESSION));
    notes_text = config::read_file(config::folder() / L"notes.txt", MAX_BODY);
    note_book = std::make_shared<const notes::Notes>(notes::parse(notes_text));
    // Como nos objetivos: nunca é 0.
    notes_revision = static_cast<unsigned>(std::time(nullptr));
    if (!body_text.empty()) { revision = static_cast<unsigned>(std::time(nullptr)); rebuild_rows(); }
    listener = std::thread(listen_loop);
}

void stop() {
    if (!listener.joinable()) return;
    stopping = true;
    listener.join();
    // Acorda as ligações abertas e espera que saiam, para o DLL poder ser descarregado.
    for (int i = 0; i < 100; i++) {
        {
            std::lock_guard hold(lock);
            if (clients.empty()) break;
            for (const SOCKET s : clients) shutdown(s, SD_BOTH);
        }
        Sleep(10);
    }
    WSACleanup();
}

void set_now(int game_id, int slot) {
    std::lock_guard hold(lock);
    if (game_id == now_id && slot == now_slot) return;
    now_id = game_id;
    now_slot = slot;
    now_revision++;
}

bool take_pick(int& game_id) {
    std::lock_guard hold(lock);
    if (wanted < 0) return false;
    game_id = std::exchange(wanted, -1);
    return true;
}

void set_pick(int state, int game_id) {
    std::lock_guard hold(lock);
    if (state == pick_state && game_id == pick_id) return;
    pick_state = state;
    pick_id = game_id;
    now_revision++;
}

std::shared_ptr<const book::Book> charts() {
    std::lock_guard hold(lock);
    return chart_book;
}

std::vector<Notice> take_notices() {
    std::lock_guard hold(lock);
    return std::exchange(notices, {});
}

std::string import_status() {
    std::lock_guard hold(lock);
    return std::chrono::steady_clock::now() < status_until ? status_text : "";
}

std::shared_ptr<const book::Last> last_play() {
    std::lock_guard hold(lock);
    return newest;
}

double floor_vf() {
    std::lock_guard hold(lock);
    return fiftieth;
}

void choose_goal(int game_id, const std::string& label, int score, int lamp) {
    const auto at = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    std::lock_guard hold(lock);
    std::erase_if(edits, [&](const Edit& e) { return e.game_id == game_id && e.label == label; });
    if (edits.size() >= MAX_ROWS) edits.erase(edits.begin());
    edits.push_back({game_id, label, score, lamp, at});
    rebuild_goals();
    goals_revision++;
    now_revision++;
    config::write_file(config::folder() / L"goal-edits.txt", edits_text());
}

std::shared_ptr<const book::Book> goals() {
    std::lock_guard hold(lock);
    return goal_book;
}

std::shared_ptr<const notes::Notes> marks() {
    std::lock_guard hold(lock);
    return note_book;
}

void add_play(int game_id, int slot) {
    const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    std::lock_guard hold(lock);
    // Sempre depois da anterior, mesmo que o relógio do PC ande para trás.
    plays.push_back({game_id, slot, plays.empty() ? now : std::max<long long>(now, plays.back().at + 1)});
    if (plays.size() > MAX_PLAYS) plays.erase(plays.begin());
    rebuild_rows();
    now_revision++;
    config::write_file(config::folder() / L"plays.txt", plays_text());
}

void set_lan(bool on) { want_lan = on; }

Status status() {
    std::lock_guard hold(lock);
    return {is_running, is_lan, port_number, code, addresses, problem};
}

bool rows(unsigned& seen, std::vector<Row>& out) {
    std::lock_guard hold(lock);
    if (seen == shown) return false;
    seen = shown;
    out = parsed;
    return true;
}
}
