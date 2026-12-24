#pragma once

// Abre a app no browser predefinido, sem tirar o jogo da frente.
namespace launch {
void app(int port);
/** Passados uns segundos: deixa outra vez os outros programas virem para a frente. */
void done();
}
