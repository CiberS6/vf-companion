#pragma once
#include <string>
#include <vector>

// Lê o zip de uma versão nova, para não depender de um programa que falte no Wine.
namespace unzip {
struct File { std::string name, data; };
/** Devolve vazio se o zip estiver estragado ou passar de `most` bytes. Os nomes vêm com "/". */
std::vector<File> read(const std::string& zip, size_t most);
}
