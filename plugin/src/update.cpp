#include <windows.h>
#include <bcrypt.h>
#include <winhttp.h>

#include "update.h"

#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <mutex>
#include <string_view>
#include <thread>
#include <utility>

#include "config.h"
#include "overlay.h"
#include "unzip.h"

namespace fs = std::filesystem;

namespace update {
namespace {
constexpr const char* API = "https://api.github.com/repos/CiberS6/vf-companion/releases/latest";
constexpr const char* DOWNLOADS = "https://github.com/CiberS6/vf-companion/releases/download/";
constexpr size_t MAX_ANSWER = 1024 * 1024, MAX_ZIP = 32 * 1024 * 1024, MAX_FILES = 96 * 1024 * 1024;
/** O arranque do jogo já tem muito que fazer. */
constexpr auto FIRST_LOOK = std::chrono::seconds(15);

std::mutex lock;  // protege até "wanted"
Status now;
/** Soma de controlo e tamanho do zip mais recente, dados pelo GitHub. */
std::string digest;
size_t zip_size = 0;
Task wanted = Task::none;
std::condition_variable wake;
std::atomic_bool stopping = false;
/** Como no servidor: nunca é destruída. */
std::thread& worker = *new std::thread;

std::mutex request_lock;
HINTERNET open_request = nullptr;
void close_request() {
    std::lock_guard hold(request_lock);
    if (open_request) WinHttpCloseHandle(std::exchange(open_request, nullptr));
}

fs::path own_dll() {
    HMODULE self = nullptr;
    wchar_t path[MAX_PATH * 4]{};
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, reinterpret_cast<const wchar_t*>(&own_dll), &self);
    GetModuleFileNameW(self, path, static_cast<DWORD>(std::size(path)));
    return path;
}

struct Handle {
    HINTERNET it;
    explicit Handle(HINTERNET handle) : it(handle) {}
    ~Handle() { if (it) WinHttpCloseHandle(it); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};

/** Só https, com o certificado conferido pelo Windows, também nos reencaminhamentos. */
std::string download(const std::string& url, size_t most, std::string& out) {
    const std::string failed = "Could not reach GitHub";
    constexpr std::string_view SCHEME = "https://";
    if (!url.starts_with(SCHEME)) return failed;
    const auto slash = url.find('/', SCHEME.size());
    const std::wstring host(url.begin() + SCHEME.size(), url.begin() + static_cast<std::ptrdiff_t>(slash)), path(url.begin() + static_cast<std::ptrdiff_t>(slash), url.end());
    const Handle session(WinHttpOpen(L"vf-companion", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
    if (!session.it) return failed;
    WinHttpSetTimeouts(session.it, 10000, 10000, 10000, 15000);
    const Handle connection(WinHttpConnect(session.it, host.c_str(), INTERNET_DEFAULT_HTTPS_PORT, 0));
    if (!connection.it) return failed;
    HINTERNET request;
    {
        std::lock_guard hold(request_lock);
        if (stopping) return failed;
        request = open_request = WinHttpOpenRequest(connection.it, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
    }
    // Fechar o pedido noutra thread é o que o interrompe quando o jogo fecha.
    struct Closer { ~Closer() { close_request(); } } closer;
    if (!request || !WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) || !WinHttpReceiveResponse(request, nullptr)) return failed;
    DWORD status = 0, size = sizeof(status);
    if (!WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX)) return failed;
    if (status != 200) return "GitHub answered " + std::to_string(status);
    std::array<char, 16 * 1024> part;
    for (;;) {
        DWORD got = 0;
        if (stopping || !WinHttpReadData(request, part.data(), static_cast<DWORD>(part.size()), &got)) return failed;
        if (!got) return "";
        if (out.size() + got > most) return "The download is too big";
        out.append(part.data(), got);
    }
}

Fetch fetch = download;
fs::path dll;

/** Percorre um JSON sem o guardar. Um erro deixa `bad` ligado. */
struct Json {
    const std::string& in;
    size_t at = 0;
    bool bad = false;

    char peek() {
        while (at < in.size() && (in[at] == ' ' || in[at] == '\n' || in[at] == '\r' || in[at] == '\t')) at++;
        if (at >= in.size()) { bad = true; return 0; }
        return in[at];
    }
    bool eat(char c) { if (peek() != c) return false; at++; return true; }
    std::string text() {
        std::string out;
        if (!eat('"')) { bad = true; return out; }
        for (; at < in.size() && in[at] != '"'; at++) {
            if (in[at] == '\\' && ++at >= in.size()) break;
            out += in[at];
        }
        if (at++ >= in.size()) bad = true;
        return out;
    }
    std::string word() {
        peek();
        const auto from = at;
        while (at < in.size() && std::string_view(",]} \r\n\t").find(in[at]) == std::string_view::npos) at++;
        if (at == from) bad = true;
        return in.substr(from, at - from);
    }
    template <class F> void object(F field) {
        if (!eat('{')) { bad = true; return; }
        if (eat('}')) return;
        do {
            const auto key = text();
            if (bad || !eat(':')) { bad = true; return; }
            field(key);
        } while (!bad && eat(','));
        if (!eat('}')) bad = true;
    }
    template <class F> void list(F item) {
        if (!eat('[')) { bad = true; return; }
        if (eat(']')) return;
        do item(); while (!bad && eat(','));
        if (!eat(']')) bad = true;
    }
    void skip(int depth = 0) {
        if (depth > 32) { bad = true; return; }
        const char c = peek();
        if (c == '{') object([&](const std::string&) { skip(depth + 1); });
        else if (c == '[') list([&] { skip(depth + 1); });
        else if (c == '"') text();
        else word();
    }
};

struct Release { std::string version, digest; size_t size = 0; };
/** Devolve uma versão vazia se faltar alguma coisa, incluindo o zip. */
Release read_release(const std::string& answer) {
    struct Asset { std::string name, digest; size_t size = 0; };
    std::string tag;
    std::vector<Asset> assets;
    Json json{answer};
    json.object([&](const std::string& key) {
        if (key == "tag_name") tag = json.text();
        else if (key == "assets") json.list([&] {
            Asset a;
            json.object([&](const std::string& field) {
                if (field == "name") a.name = json.text();
                else if (field == "digest" && json.peek() == '"') a.digest = json.text();
                else if (field == "size") a.size = std::strtoull(json.word().c_str(), nullptr, 10);
                else json.skip();
            });
            assets.push_back(a);
        });
        else json.skip();
    });
    if (json.bad || !tag.starts_with('v')) return {};
    const auto version = tag.substr(1);
    for (const auto& a : assets) {
        if (a.name == "vf-companion-" + version + ".zip" && a.digest.size() == 71 && a.digest.starts_with("sha256:")) return {version, a.digest.substr(7), a.size};
    }
    return {};
}

std::string sha256(const std::string& data) {
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    BCRYPT_HASH_HANDLE hash = nullptr;
    std::array<unsigned char, 32> out{};
    bool ok = BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) == 0
        && BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0) == 0
        && BCryptHashData(hash, reinterpret_cast<unsigned char*>(const_cast<char*>(data.data())), static_cast<ULONG>(data.size()), 0) == 0
        && BCryptFinishHash(hash, out.data(), static_cast<ULONG>(out.size()), 0) == 0;
    if (hash) BCryptDestroyHash(hash);
    if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0);
    if (!ok) return "";
    std::string text;
    for (const auto byte : out) { text += "0123456789abcdef"[byte >> 4]; text += "0123456789abcdef"[byte & 15]; }
    return text;
}

std::array<int, 3> parts(const std::string& version) {
    std::array<int, 3> out{-1, -1, -1};
    size_t at = 0;
    for (size_t i = 0; i < 3; i++) {
        const auto from = at;
        while (at < version.size() && at - from < 6 && version[at] >= '0' && version[at] <= '9') at++;
        if (at == from || (i < 2 ? at >= version.size() || version[at] != '.' : at != version.size())) return {-1, -1, -1};
        out[i] = std::atoi(version.substr(from, at - from).c_str());
        at++;
    }
    return out;
}

/** Só letras simples, para um nome do zip nunca sair da pasta. */
bool good_path(const std::string& path) {
    for (size_t from = 0; from <= path.size();) {
        const auto stop = std::min(path.find('/', from), path.size());
        const auto part = path.substr(from, stop - from);
        if (part.empty() || part.front() == '.' || part.back() == '.') return false;
        for (const char c : part) if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_')) return false;
        from = stop + 1;
    }
    return true;
}

fs::path next_folder() { return config::folder() / L"next"; }
fs::path previous_folder() { return config::folder() / L"previous"; }
std::string version_in(const fs::path& folder) {
    const auto version = config::read_file(folder / L"version.txt", 32);
    std::error_code error;
    return parts(version)[0] >= 0 && fs::is_regular_file(folder / L"vfcompanion.dll", error) ? version : "";
}

/** Um antivírus pode estar a ler o ficheiro: tenta durante um segundo. */
bool move(const fs::path& from, const fs::path& to) {
    for (int i = 0; i < 10; i++) {
        std::error_code error;
        fs::rename(from, to, error);
        if (!error) return true;
        Sleep(100);
    }
    return false;
}

/**
 * Apaga os ficheiros e deixa as pastas. Enquanto outro programa tiver uma aberta (o Explorador, um antivírus),
 * o Windows não deixa mudar-lhe o nome nem voltar a criá-la depois de apagada.
 */
void clear(const fs::path& folder) {
    std::error_code error;
    std::vector<fs::path> files;
    for (fs::recursive_directory_iterator it(folder, error), end; !error && it != end; it.increment(error)) if (!it->is_directory(error)) files.push_back(it->path());
    for (const auto& file : files) fs::remove(file, error);
}
/** Passa os ficheiros de uma pasta para outra, no lugar dos que lá estavam. Se falhar, a origem fica inteira. */
bool move_folder(const fs::path& from, const fs::path& to) {
    std::error_code error;
    clear(to);
    fs::create_directories(to, error);
    fs::copy(from, to, fs::copy_options::recursive | fs::copy_options::overwrite_existing, error);
    if (error) { clear(to); return false; }
    clear(from);
    return true;
}

/** Põe o DLL de "next" no lugar deste, que passa para "previous". O site espera pelo próximo arranque. */
std::string swap_dll() {
    const std::string failed = "Could not replace the plugin file";
    std::error_code error;
    clear(previous_folder());
    fs::create_directories(previous_folder(), error);
    if (!config::write_file(previous_folder() / L"version.txt", VF_VERSION)) return failed;
    if (!move(dll, previous_folder() / L"vfcompanion.dll")) return failed;
    if (move(next_folder() / L"vfcompanion.dll", dll)) return "";
    move(previous_folder() / L"vfcompanion.dll", dll);
    return failed;
}

std::string install(const std::string& version, const std::string& expected, size_t size) {
    std::string zip;
    if (const auto problem = fetch(DOWNLOADS + ("v" + version) + "/vf-companion-" + version + ".zip", MAX_ZIP, zip); !problem.empty()) return problem;
    if (zip.size() != size || sha256(zip) != expected) return "The download is damaged. Try again";
    const auto files = unzip::read(zip, MAX_FILES);
    const std::string top = "vf-companion-" + version + "/", site = "vfcompanion/site/";
    std::error_code error;
    clear(next_folder());
    bool has_dll = false, has_site = false;
    for (const auto& file : files) {
        if (!file.name.starts_with(top)) continue;
        const auto name = file.name.substr(top.size());
        const bool is_dll = name == "vfcompanion.dll";
        if (!is_dll && !name.starts_with(site)) continue;
        if (!good_path(name)) return "The download has a file that should not be there";
        const auto to = next_folder() / (is_dll ? name : name.substr(sizeof("vfcompanion/") - 1));
        fs::create_directories(to.parent_path(), error);
        if (!config::write_file(to, file.data)) return "Could not write to the vfcompanion folder";
        has_dll = has_dll || (is_dll && file.data.starts_with("MZ"));
        has_site = has_site || name == site + "index.html";
    }
    if (!has_dll || !has_site) return "The download is not complete";
    if (!config::write_file(next_folder() / L"version.txt", version)) return "Could not write to the vfcompanion folder";
    return swap_dll();
}

/** A versão guardada passa a ser a próxima, pelo mesmo caminho de uma nova. */
std::string go_back() {
    std::error_code error;
    if (version_in(previous_folder()).empty() || !fs::is_regular_file(previous_folder() / L"site" / L"index.html", error)) return "There is no older version to go back to";
    clear(next_folder());
    if (!move_folder(previous_folder(), next_folder())) return "Could not write to the vfcompanion folder";
    const auto problem = swap_dll();
    // Sem a troca, a versão antiga volta para onde estava.
    if (!problem.empty()) move_folder(next_folder(), previous_folder());
    return problem;
}

void loop(bool look) {
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    const auto first = std::chrono::steady_clock::now() + FIRST_LOOK;
    while (!stopping) {
        Task task;
        {
            std::unique_lock hold(lock);
            const auto ready = [] { return stopping || wanted != Task::none; };
            if (!look) wake.wait(hold, ready);
            else if (!wake.wait_until(hold, first, ready)) wanted = Task::check;
            if (stopping) return;
            look = false;
            task = std::exchange(wanted, Task::none);
        }
        try { run(task); } catch (...) {
            std::lock_guard hold(lock);
            now.state = State::failed;
            now.problem = "Something went wrong";
        }
    }
}
}

const char* name(State state) {
    static constexpr const char* NAMES[] = {"idle", "checking", "current", "available", "working", "done", "failed"};
    return NAMES[static_cast<int>(state)];
}

bool newer(const std::string& a, const std::string& b) {
    const auto x = parts(a), y = parts(b);
    return x[0] >= 0 && y[0] >= 0 && x > y;
}

void pretend(Fetch other, fs::path file) { fetch = std::move(other); dll = std::move(file); }

std::string finish() {
    std::error_code error;
    if (dll.empty()) dll = own_dll();
    const auto next = next_folder();
    std::string said;
    if (fs::exists(next / L"version.txt", error)) {
        // Outra versão: alguém copiou entretanto o DLL à mão, e o site que está à espera já não serve.
        const bool ours = config::read_file(next / L"version.txt", 32) == VF_VERSION && fs::is_regular_file(next / L"site" / L"index.html", error);
        const auto site = config::folder() / L"site", old = previous_folder() / L"site";
        bool done = !ours;
        if (ours) {
            const bool had = fs::exists(site / L"index.html", error);
            if (!had || move_folder(site, old)) {
                done = move_folder(next / L"site", site);
                if (!done && had) move_folder(old, site);
            }
            said = done ? "updated to " VF_VERSION : "the update could not replace the site folder";
        }
        // Se falhou, fica para a próxima vez que o jogo abrir.
        if (done) clear(next);
    }
    std::lock_guard hold(lock);
    now.previous = version_in(previous_folder());
    if (!fs::is_regular_file(previous_folder() / L"site" / L"index.html", error)) now.previous.clear();
    return said;
}

void run(Task task) {
    std::string version, expected;
    size_t size = 0;
    {
        std::lock_guard hold(lock);
        // Depois de trocar, só resta voltar a abrir o jogo.
        if (now.state == State::done || task == Task::none) return;
        if (task == Task::install && now.latest.empty()) return;
        if (task == Task::back && now.previous.empty()) return;
        version = task == Task::back ? now.previous : now.latest;
        expected = digest;
        size = zip_size;
        now.state = task == Task::check ? State::checking : State::working;
        now.problem.clear();
    }
    if (task != Task::check) {
        const auto problem = task == Task::back ? go_back() : install(version, expected, size);
        if (!problem.empty() && task == Task::install) clear(next_folder());
        const auto kept = version_in(previous_folder());
        std::lock_guard hold(lock);
        now.state = problem.empty() ? State::done : State::failed;
        now.problem = problem;
        now.previous = kept;
        if (problem.empty()) now.latest = version;
        return;
    }
    std::string answer;
    auto problem = fetch(API, MAX_ANSWER, answer);
    const auto release = problem.empty() ? read_release(answer) : Release{};
    if (problem.empty() && parts(release.version)[0] < 0) problem = "Could not read the latest version";
    const bool fresh = newer(release.version, VF_VERSION);
    std::lock_guard hold(lock);
    now.state = !problem.empty() ? State::failed : fresh ? State::available : State::current;
    now.problem = problem;
    if (!problem.empty()) return;
    now.latest = fresh ? release.version : "";
    digest = release.digest;
    zip_size = release.size;
}

void start(bool look) { worker = std::thread(loop, look); }

void stop() {
    if (!worker.joinable()) return;
    { std::lock_guard hold(lock); stopping = true; }
    wake.notify_all();
    close_request();
    worker.join();
}

void ask(Task task) {
    {
        std::lock_guard hold(lock);
        if (now.state == State::checking || now.state == State::working) return;
        wanted = task;
    }
    wake.notify_all();
}

Status status() {
    std::lock_guard hold(lock);
    return now;
}

std::string json() {
    const auto s = status();
    // As frases são todas deste ficheiro e as versões só têm números e pontos: não há nada a escapar.
    return std::string("{\"version\":\"" VF_VERSION "\",\"state\":\"") + name(s.state) + "\",\"latest\":\"" + s.latest + "\",\"previous\":\"" + s.previous + "\",\"problem\":\"" + s.problem + "\"}";
}
}
