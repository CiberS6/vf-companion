#pragma once
#include <memory>
#include <string>
#include <utility>
#include <vector>
#include "book.h"
#include "notes.h"

// Servidor pequeno: entrega o site e guarda a sessão. Corre em threads próprias, fora das do jogo.
namespace server {
struct Row {
    /** 'S' resumo, 'P' parte da sessão, 'I' mapa. */
    char kind = 'I';
    bool done = false;
    /** 1 a 5, ou 0 sem estimativa. */
    int meter = 0;
    std::string text, goal, difficulty, gain;
    /** Número da música no jogo; 0 numa lista guardada por uma app antiga. */
    int game_id = 0;
};
/** Um mapa jogado, com a hora deste PC em milissegundos. */
struct Play { int game_id = 0, slot = 0; long long at = 0; };
struct Status {
    bool running = false;
    bool lan = false;
    int port = 0;
    std::string code;
    /** Endereço e, se não for a rede de casa, por onde: "PC hotspot" ou "USB cable". */
    std::vector<std::pair<std::string, std::string>> addresses;
    std::string error;
};

/** `open_app`: abrir a app no browser, se nenhuma página deste PC se ligar entretanto. */
void start(int port, bool lan, bool open_app);
void stop();
/** A mudança é feita pela thread do servidor, para não parar o jogo. */
void set_lan(bool on);
Status status();
/** Copia as linhas só se mudaram desde `seen`. */
bool rows(unsigned& seen, std::vector<Row>& out);
/** Música em que o jogador está, para a app no telemóvel a acompanhar. */
void set_now(int game_id, int slot);
/** Mapa que a app pediu para escolher no jogo: false se não há pedido novo. 0 é para parar. */
bool take_pick(int& game_id);
/** Como vai a escolha; os números são os de pick::State. */
void set_pick(int state, int game_id);
/** O último resumo dos mapas enviado pela app; nunca é nulo. */
std::shared_ptr<const book::Book> charts();
/** Objetivos escolhidos pelo jogador, só com os mapas que os têm; nunca é nulo. */
std::shared_ptr<const book::Book> goals();
/** A última play que chegou ao Kamaitachi; nunca é nula. */
std::shared_ptr<const book::Last> last_play();
/** Um objetivo cumprido, como a app o escreve. */
struct Notice { std::string title, label, result, gain; };
/** Os avisos ainda por mostrar; ficam entregues. */
std::vector<Notice> take_notices();
/** O que a app diz da importação de scores, já na língua do jogador; vazio se não houver nada para mostrar. */
std::string import_status();
/** VF do 50.º lugar do jogador, ou -1 se a app ainda não o enviou. */
double floor_vf();
/** Objetivo escolhido na janela do jogo. Score 0: volta ao sugerido. A app recebe-o quando estiver ligada. */
void choose_goal(int game_id, const std::string& label, int score, int lamp);
/** Escondidos e partes marcadas; nunca é nulo. */
std::shared_ptr<const notes::Notes> marks();
/** O jogador jogou este mapa: fica feito na sessão, aqui e na app. */
void add_play(int game_id, int slot);
std::vector<Row> parse_rows(const std::string& body);
}
