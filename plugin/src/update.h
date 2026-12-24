#pragma once
#include <filesystem>
#include <functional>
#include <string>

// Versões novas do plugin. Pergunta ao GitHub e só instala quando o jogador carrega no botão.
// O DLL troca-se logo, porque o Windows deixa mudar o nome a um que está em uso; o site troca-se quando o jogo volta a abrir.
namespace update {
enum class State { idle, checking, current, available, working, done, failed };
enum class Task { none, check, install, back };
struct Status {
    State state = State::idle;
    /** A versão mais recente, se for mais nova do que esta. Com `done`, a que entra a seguir. */
    std::string latest;
    /** A versão guardada para voltar atrás, ou "". */
    std::string previous;
    std::string problem;
};
/** Descarrega um endereço para `out`, até `most` bytes. Devolve o erro, ou "". */
using Fetch = std::function<std::string(const std::string& url, size_t most, std::string& out)>;

/** Acaba uma atualização feita na última vez. Antes de o servidor abrir. Devolve a frase para o log, ou "". */
std::string finish();
/** Com `look`, procura uma versão nova pouco depois de o jogo abrir. */
void start(bool look);
void stop();
void ask(Task task);
Status status();
/** O estado em JSON, para a app. */
std::string json();

const char* name(State state);
/** true se `a` for uma versão mais recente do que `b`. Uma que não se perceba nunca é. */
bool newer(const std::string& a, const std::string& b);
/** Só para os testes: outra origem e outro DLL. */
void pretend(Fetch fetch, std::filesystem::path dll);
/** Faz já uma tarefa, nesta thread. */
void run(Task task);
}
