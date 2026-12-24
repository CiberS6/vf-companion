// Entrada do plugin: liga ao kit do spice2x, regista as versões no log e pede para desenhar.
#include <cstdio>
#include "canvas.h"
#include "config.h"
#include "jump.h"
#include "overlay.h"
#include "server.h"
#include "update.h"
#include "watch.h"
#include "spicesdk.h"

namespace {
SPICE_SDK_V0 spice{};

void info(const char* text) { spice.log(SPICE_SDK_LOG_LEVEL_INFO, "vfcompanion", text); }

void press(unsigned id, bool on) { spice.set_button(id, on, on ? 1.0f : 0.0f); }
bool held(unsigned id) {
    bool on = false;
    return spice.get_button(id, &on, nullptr) == SPICE_SDK_STATUS_SUCCESS && on;
}

void __cdecl on_destroy() {
    canvas::stop();
    overlay::release();
    jump::remove();
    watch::remove();
    update::stop();
    server::stop();
    info("closing");
}
}

SPICE_SDK_ENTRY_POINT spice_sdk_entry_point(spice_sdk_init_func* init) {
    spice.size = sizeof(spice);
    if (init(0, on_destroy, &spice) != SPICE_SDK_STATUS_SUCCESS) return 0;

    char line[160];
    SPICE_SDK_AVS_INFO game{};
    if (spice.get_avs_info(&game) == SPICE_SDK_STATUS_SUCCESS) {
        std::snprintf(line, sizeof(line), "version %s, game %.3s %.10s", VF_VERSION, game.model, game.ext);
        info(line);
        overlay::set_game(game.model, game.ext);
    }
    // Um spice2x antigo deixa a nulo as funções que não tem: aí a janela é desenhada por nós.
    bool window = false;
    if (spice.register_d3d9) {
        const auto status = spice.register_d3d9(overlay::on_event, nullptr);
        window = status == SPICE_SDK_STATUS_SUCCESS;
        std::snprintf(line, sizeof(line), window ? "window ready (Home key)" : "window failed: %d", static_cast<int>(status));
    } else {
        const char* problem = canvas::start(overlay::on_event);
        window = !problem;
        std::snprintf(line, sizeof(line), window ? "window ready (Home key), drawn by the plugin" : "window failed: %s", problem);
    }
    info(line);
    const auto options = config::load();
    if (const auto said = update::finish(); !said.empty()) info(said.c_str());
    server::start(options.port, options.lan, options.app);
    update::start(options.updates);
    // Sem janela, o site funciona na mesma, e é aqui que se encontra o código.
    if (!window) {
        std::snprintf(line, sizeof(line), "open http://localhost:%d and use the code %s", options.port, server::status().code.c_str());
        info(line);
    }
    std::snprintf(line, sizeof(line), "watching game files: %d links", watch::install());
    info(line);
    overlay::set_log(info);
    if (spice.set_button && spice.get_button) overlay::set_buttons({press, held});
    return 1;
}
