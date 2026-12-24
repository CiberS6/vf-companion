#pragma once
#include "spicesdk.h"

// Os testes compilam-no também com uma versão antiga.
#ifndef VF_VERSION
#define VF_VERSION "0.11.0"
#endif

// Janela por cima do jogo. Tudo corre na thread que desenha o jogo.
namespace overlay {
/** Botões do jogo: carregar ou largar um, e ver se o jogador tem algum carregado. */
struct Buttons {
    void (*press)(unsigned id, bool on) = nullptr;
    bool (*held)(unsigned id) = nullptr;
};
void set_buttons(Buttons buttons);
/** Larga o knob, se estiver carregado por nós. */
void release();
void set_log(void (*log)(const char* text));
void set_game(const char* model, const char* ext);
void __cdecl on_event(SPICE_SDK_D3D9_EVENT event, const SPICE_SDK_D3D9_FRAME* frame, void* userdata);
}
