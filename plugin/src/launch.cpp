#include "launch.h"

#include <windows.h>
#include <objbase.h>
#include <shellapi.h>
#include <cstdlib>
#include <string>

#include "config.h"

namespace launch {
namespace {
bool elevated() {
    HANDLE token = nullptr;
    TOKEN_ELEVATION state{};
    DWORD size = 0;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return false;
    const bool ok = GetTokenInformation(token, TokenElevation, &state, sizeof(state), &size);
    CloseHandle(token);
    return ok && state.TokenIsElevated;
}
}

void app(int port) {
    const std::wstring url = L"http://localhost:" + std::to_wstring(port) + L"/last";
    // Nos testes escreve o endereço em vez de abrir o browser.
    if (std::getenv("VFCOMPANION_TEST_BROWSER")) { config::write_file(config::folder() / L"opened.txt", std::string(url.begin(), url.end())); return; }
    const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    // O browser abre atrás do jogo. Só funciona se o jogo estiver à frente, que é quando faz falta.
    LockSetForegroundWindow(LSFW_LOCK);
    // Com o jogo como administrador, o browser não o deve ser: pede-se ao Explorador, que corre como o utilizador.
    if (elevated()) ShellExecuteW(nullptr, L"open", L"explorer.exe", url.c_str(), nullptr, SW_SHOWNOACTIVATE);
    else ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNOACTIVATE);
    if (SUCCEEDED(com)) CoUninitialize();
}

void done() {
    if (!std::getenv("VFCOMPANION_TEST_BROWSER")) LockSetForegroundWindow(LSFW_UNLOCK);
}
}
