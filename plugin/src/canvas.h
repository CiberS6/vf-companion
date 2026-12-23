#pragma once
#include "spicesdk.h"

// Janela para um spice2x antigo, que ainda não sabe desenhar as dos plugins (antes da versão 26-09-12).
// Liga-se às funções do D3D9 que mostram cada imagem e avisa pela mesma função que o spice2x usaria.
namespace canvas {
/** Devolve nulo se ficou pronta, ou o que falhou. */
const char* start(spice_sdk_d3d9_callback_func* callback);
/** Deixa de desenhar. As ligações ficam, sem fazer nada: outro plugin pode ter-se ligado por cima. */
void stop();
}
