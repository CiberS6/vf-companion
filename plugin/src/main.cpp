// Entrada do plugin: liga ao kit do spice2x, regista as versões no log e pede para desenhar.
#include <cstdio>
#include "config.h"
#include "jump.h"
#include "overlay.h"
#include "server.h"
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
    overlay::release();
    jump::remove();
    watch::remove();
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
    // Um spice2x antigo deixa a nulo as funções que não tem.
    if (!spice.register_d3d9) {
        info("this spice2x cannot draw windows; please update it");
        return 1;
    }
    const auto status = spice.register_d3d9(overlay::on_event, nullptr);
    std::snprintf(line, sizeof(line), status == SPICE_SDK_STATUS_SUCCESS
        ? "window ready (Home key)" : "window failed: %d", static_cast<int>(status));
    info(line);
    const auto options = config::load();
    server::start(options.port, options.lan);
    std::snprintf(line, sizeof(line), "watching game files: %d links", watch::install());
    info(line);
    overlay::set_log(info);
    if (spice.set_button && spice.get_button) overlay::set_buttons({press, held});
    return 1;
}
