#pragma once
#include <cstddef>
#include <cstdint>

// Salto direto para uma música. A escolha de músicas do jogo pergunta em cada imagem à página de pesquisa do
// subscreen se o jogador escolheu alguma, e é o jogo que abre a pasta e lá vai. Aqui só se responde por essa página:
// escreve-se o número da música e liga-se o sinal, por instantes. Mais nada do jogo é mudado.
namespace jump {
/** Onde estão as coisas nesta versão do jogo. Descobre-se no próprio módulo; `ok` só se tudo bater certo. */
struct Layout {
    bool ok = false;
    /** Tabela de funções da página de pesquisa: serve para reconhecer o objeto. */
    uintptr_t table = 0;
    /** Função do jogo que devolve o dono das páginas do subscreen, e onde ele guarda a de pesquisa. */
    uintptr_t owner = 0;
    uint32_t page = 0;
    /** Na página: o sinal "foi escolhida" (um byte) e o número da música. */
    uint32_t flag = 0, song = 0;
    /** Lugar, na 2.ª tabela da página, da função que a atualiza em cada imagem, e quanto o objeto anda nessa tabela. */
    uintptr_t update = 0;
    uint32_t shift = 0;
};
Layout find(const unsigned char* base, size_t size);

/** Procura no jogo já carregado. Devolve false numa versão que não conhece. */
bool prepare();
bool ready();
/** Pede o salto. Chama-se em cada imagem até o jogo lá chegar; devolve false se não der. */
bool hold(int song);
/** Retira o pedido e deixa a página como estava. */
void clear();
/** Desfaz a ligação ao jogo, ao fechar. */
void remove();

/** Para os testes, com uma página a fingir. */
void use(const Layout& layout);
}
