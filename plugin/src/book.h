#pragma once
#include <map>
#include <string>
#include <vector>

// Resumo dos mapas do jogador, feito pela app: o que o cartão do mapa atual mostra.
namespace book {
struct Chart {
    int slot = 0;
    int meter = 0;
    std::string label, record, goal, difficulty, gain;
};
struct Song { std::string title; std::vector<Chart> charts; };
using Book = std::map<int, Song>;

/** Uma linha por música ("T") e por mapa ("C"), com os campos separados por tabulações. */
Book parse(const std::string& body);
/** VF do 50.º lugar, na linha "F" do resumo; -1 num resumo antigo. */
double floor_of(const std::string& body);
/** A última play que a app viu no Kamaitachi, na linha "L"; at 0 = nenhuma. */
struct Last { long long at = 0; std::string title, label, result, gain, note, points; bool goal = false; };
Last last_of(const std::string& body);
/** Parte uma linha em campos. */
std::vector<std::string> cells(const std::string& line);
}
