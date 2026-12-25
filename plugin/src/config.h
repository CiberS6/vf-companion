#pragma once
#include <filesystem>
#include <string>

// Pasta "vfcompanion", ao lado do DLL: site, opções, chave dos aparelhos e última sessão.
namespace config {
struct Options {
    int port = 8573;
    /** Aceitar o telemóvel. Desligado, só este PC consegue ligar-se. */
    bool lan = false;
    float opacity = 0.92f;
    /** Abrir a janela com o jogo. Desligado, só aparece com a tecla Home. */
    bool open = false;
    /** Perguntar ao GitHub se há uma versão nova quando o jogo abre. Nunca instala sozinho. */
    bool updates = true;
    /** Abrir a app no browser do Windows com o jogo. */
    bool app = false;
    /** Avisar de um objetivo cumprido, na escolha de músicas, mesmo com a janela escondida. */
    bool notices = true;
};
const std::filesystem::path& folder();
Options load();
void save(const Options& options);
std::string read_file(const std::filesystem::path& path, size_t most);
bool write_file(const std::filesystem::path& path, const std::string& text);
}
