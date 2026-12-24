// Testa as atualizações sem rede e sem o jogo, numa pasta à parte. Compila-se com duas versões, para fazer de antes e de depois.
// uso: update.exe <passo> <zip feito como o package.ps1>
#include <windows.h>
#include <bcrypt.h>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <string>
#include <utility>
#include <vector>
#include "../src/config.h"
#include "../src/overlay.h"
#include "../src/unzip.h"
#include "../src/update.h"

namespace fs = std::filesystem;
using update::State;
using update::Task;

static int failures = 0;
static void check(bool ok, const char* what) { if (!ok) { failures++; std::printf("FALHOU (%s): %s [%s]\n", VF_VERSION, what, update::json().c_str()); } }
static std::string read(const fs::path& path) { return config::read_file(path, 64 * 1024 * 1024); }

static std::string number(unsigned value, int bytes) { std::string out; for (int i = 0; i < bytes; i++) out += static_cast<char>(value >> 8 * i); return out; }
static unsigned crc(const std::string& data) {
    unsigned out = ~0u;
    for (const char c : data) { out ^= static_cast<unsigned char>(c); for (int i = 0; i < 8; i++) out = out >> 1 ^ (0xEDB88320u & (0u - (out & 1))); }
    return ~out;
}
/** Um zip sem compressão. */
static std::string pack(const std::vector<std::pair<std::string, std::string>>& files) {
    std::string out, list;
    for (const auto& [name, data] : files) {
        const auto size = static_cast<unsigned>(data.size());
        const std::string shared = number(crc(data), 4) + number(size, 4) + number(size, 4) + number(static_cast<unsigned>(name.size()), 2) + number(0, 2);
        list += "PK\x01\x02" + number(20, 2) + number(20, 2) + number(0, 8) + shared + number(0, 6) + number(0, 4) + number(static_cast<unsigned>(out.size()), 4) + name;
        out += "PK\x03\x04" + number(20, 2) + number(0, 8) + shared + name + data;
    }
    const auto from = static_cast<unsigned>(out.size()), count = static_cast<unsigned>(files.size());
    return out + list + "PK\x05\x06" + number(0, 4) + number(count, 2) + number(count, 2) + number(static_cast<unsigned>(list.size()), 4) + number(from, 4) + number(0, 2);
}
static std::string sha256(const std::string& data) {
    BCRYPT_ALG_HANDLE a = nullptr;
    unsigned char out[32]{};
    BCryptOpenAlgorithmProvider(&a, BCRYPT_SHA256_ALGORITHM, nullptr, 0);
    BCRYPT_HASH_HANDLE h = nullptr;
    BCryptCreateHash(a, &h, nullptr, 0, nullptr, 0, 0);
    BCryptHashData(h, reinterpret_cast<unsigned char*>(const_cast<char*>(data.data())), static_cast<ULONG>(data.size()), 0);
    BCryptFinishHash(h, out, 32, 0);
    BCryptDestroyHash(h);
    BCryptCloseAlgorithmProvider(a, 0);
    std::string text; char two[3];
    for (const auto byte : out) { std::snprintf(two, 3, "%02x", byte); text += two; }
    return text;
}

static std::string zip, answer, problem;
static std::vector<std::string> asked;
static std::string pretend(const std::string& url, size_t, std::string& out) {
    asked.push_back(url);
    if (!problem.empty()) return problem;
    out = url.find("api.github.com") != std::string::npos ? answer : zip;
    return "";
}
/** Uma resposta com a forma da do GitHub, com armadilhas no texto da versão. */
static void publish(const std::string& version, const std::string& content, const std::string& digest = "") {
    zip = content;
    answer = "{ \"url\": \"x\", \"author\": {\"login\": \"a\", \"tag_name\": \"v9.9.9\", \"list\": [1, [true, null], {}]}, \"tag_name\": \"v" + version + "\", \"draft\": false,\r\n \"assets\": ["
        "{\"name\": \"other.zip\", \"digest\": null, \"size\": 1}, {\"name\": \"vf-companion-" + version + ".zip\", \"label\": null, \"uploader\": {\"name\": \"b\", \"size\": 5}, \"size\": " + std::to_string(content.size())
        + ", \"digest\": \"sha256:" + (digest.empty() ? sha256(content) : digest) + "\"}], \"body\": \"\\\"tag_name\\\": \\\"v8.8.8\\\" }] \\\\\" }";
}

int main(int argc, char** argv) {
    if (argc < 3) return 2;
    const int step = std::atoi(argv[1]);
    const auto home = config::folder(), dll = home.parent_path() / "vfcompanion.dll";
    const auto released = read(argv[2]);
    update::pretend(pretend, dll);
    const std::string top = "vf-companion-0.2.0/";
    const auto good = pack({{top + "vfcompanion.dll", "MZ outro"}, {top + "vfcompanion/site/index.html", "outro"}});

    if (step == 1) {
        check(update::newer("0.11.0", "0.10.4") && update::newer("1.0.0", "0.99.99") && !update::newer("0.10.4", "0.10.4") && !update::newer("0.9.9", "0.10.0"), "ordem das versoes");
        for (const char* bad : {"", "1", "1.2", "1.2.3.4", "1.2.x", "../1.2.3", "1.2.3-beta", "9999999.0.0"}) check(!update::newer(bad, "0.0.1"), bad);
        const auto files = unzip::read(released, 64 * 1024 * 1024);
        check(files.size() == 4, "zip do PowerShell");
        check(unzip::read(released, 1000).empty(), "limite de tamanho");
        // Um zip estragado nunca pode fechar o programa: falha, ou dá o mesmo conteúdo.
        for (size_t i = 0; i < 3000; i++) {
            auto broken = released;
            broken[(i * 7919) % broken.size()] ^= static_cast<char>(1 + i % 255);
            for (const auto& f : unzip::read(broken, 64 * 1024 * 1024)) if (f.data.size() > 64 * 1024 * 1024) failures++;
            if (i < 300) unzip::read(released.substr(0, i * released.size() / 300), 64 * 1024 * 1024);
        }

        config::write_file(home / "token.txt", "chave");
        fs::create_directories(home / "site");
        config::write_file(home / "site" / "index.html", "antigo");
        config::write_file(home / "site" / "velho.js", "velho");
        const auto before = read(dll);
        const HMODULE used = LoadLibraryW(dll.c_str());
        check(used != nullptr, "o DLL esta em uso");
        check(update::finish().empty() && update::status().previous.empty(), "nada por acabar");
        update::run(Task::install);
        update::run(Task::back);
        check(asked.empty() && update::status().state == State::idle, "sem versao nova nao faz nada");

        problem = "sem rede";
        update::run(Task::check);
        check(update::status().state == State::failed && update::status().problem == "sem rede", "sem rede");
        problem.clear();
        for (const char* odd : {"", "{", "[]", "{\"tag_name\": \"v0.2.0\"}", "{\"tag_name\": \"v0.2.0\", \"assets\": [}"}) { answer = odd; update::run(Task::check); check(update::status().state == State::failed, "resposta estranha"); }
        publish("0.0.9", good);
        update::run(Task::check);
        check(update::status().state == State::current && update::status().latest.empty(), "versao mais antiga");

        const auto refuse = [&](const std::string& content, const char* what, const std::string& digest = "") {
            publish("0.2.0", content, digest);
            update::run(Task::check);
            check(update::status().state == State::available && update::status().latest == "0.2.0", "ha versao nova");
            update::run(Task::install);
            check(update::status().state == State::failed && read(dll) == before && !fs::exists(home / "next" / "version.txt") && read(home / "site" / "index.html") == "antigo", what);
        };
        refuse(good, "soma errada", std::string(64, 'a'));
        refuse("lixo", "nao e um zip");
        refuse(pack({{top + "vfcompanion.dll", "MZ outro"}}), "sem site");
        refuse(pack({{top + "vfcompanion.dll", "nada"}, {top + "vfcompanion/site/index.html", "a"}}), "nao e um DLL");
        for (const char* name : {"../../../fora.txt", "a/../../b", "C:x", "/x", "a//b", "a.", ".a"}) refuse(pack({{top + "vfcompanion.dll", "MZ"}, {top + "vfcompanion/site/index.html", "a"}, {top + "vfcompanion/site/" + name, "a"}}), name);
        check(!fs::exists(home.parent_path() / "fora.txt"), "nada fora da pasta");

        publish("0.2.0", released);
        update::run(Task::check);
        asked.clear();
        update::run(Task::install);
        check(asked == std::vector<std::string>{"https://github.com/CiberS6/vf-companion/releases/download/v0.2.0/vf-companion-0.2.0.zip"}, "endereco");
        check(update::status().state == State::done && update::status().latest == "0.2.0", "instalada");
        check(read(dll).starts_with("MZ novo") && read(home / "previous" / "vfcompanion.dll") == before, "DLL trocado com o antigo em uso");
        check(read(home / "site" / "index.html") == "antigo", "o site espera pelo proximo arranque");
        update::run(Task::check);
        check(update::status().state == State::done, "so falta voltar a abrir");
    } else if (step == 2) {
        // Outro programa com uma subpasta aberta, como o Explorador ou um antivírus: a pasta não pode mudar de nome.
        const HANDLE open = CreateFileW((home / "next" / "site" / "assets").c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
        check(open != INVALID_HANDLE_VALUE, "subpasta aberta");
        check(update::finish() == "updated to 0.2.0", "acabou ao abrir");
        CloseHandle(open);
        const auto site = home / "site";
        check(read(site / "index.html") == "novo" && !fs::exists(site / "velho.js") && read(site / "assets" / "grande.json") == read(argc > 3 ? argv[3] : ""), "site novo");
        check(read(home / "previous" / "site" / "velho.js") == "velho" && update::status().previous == "0.1.0", "antiga guardada");
        check(read(home / "token.txt") == "chave", "os dados do jogador ficam");
        publish("0.2.0", good);
        update::run(Task::check);
        check(update::status().state == State::current, "ja e a mais recente");
        update::run(Task::back);
        check(update::status().state == State::done && update::status().latest == "0.1.0" && !read(dll).starts_with("MZ novo"), "voltou atras");
    } else {
        check(update::finish() == "updated to 0.1.0", "acabou de voltar");
        check(read(home / "site" / "index.html") == "antigo" && read(home / "site" / "velho.js") == "velho" && update::status().previous == "0.2.0", "site antigo");
        // Restos de outra versão, por alguém ter copiado o DLL à mão.
        fs::create_directories(home / "next" / "site");
        config::write_file(home / "next" / "version.txt", "0.5.0");
        config::write_file(home / "next" / "site" / "index.html", "errado");
        check(update::finish().empty() && !fs::exists(home / "next" / "version.txt") && read(home / "site" / "index.html") == "antigo", "restos de outra versao");
        // A thread arranca, responde a um pedido e para depressa.
        update::start(false);
        publish("0.3.0", good);
        update::ask(Task::check);
        for (int i = 0; i < 100 && update::status().state != State::available; i++) Sleep(10);
        check(update::status().state == State::available && update::json() == "{\"version\":\"0.1.0\",\"state\":\"available\",\"latest\":\"0.3.0\",\"previous\":\"0.2.0\",\"problem\":\"\"}", "pela thread");
        const auto at = GetTickCount64();
        update::stop();
        check(GetTickCount64() - at < 500, "para depressa");
    }
    std::printf("atualizacoes, passo %d: %s\n", step, failures ? "FALHOU" : "certo");
    return failures ? 1 : 0;
}
