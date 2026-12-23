#include "canvas.h"

#include <windows.h>
#include <d3d9.h>
#include <iterator>
#include <mutex>
#include "MinHook.h"

namespace canvas {
namespace {
// Lugar de cada função nas tabelas do D3D9.
constexpr int DEVICE_RESET = 16, DEVICE_PRESENT = 17, DEVICE_PRESENT_EX = 121, DEVICE_RESET_EX = 132, CHAIN_PRESENT = 3;

using Present = HRESULT(WINAPI*)(IDirect3DDevice9*, const RECT*, const RECT*, HWND, const RGNDATA*);
using PresentEx = HRESULT(WINAPI*)(IDirect3DDevice9Ex*, const RECT*, const RECT*, HWND, const RGNDATA*, DWORD);
using ChainPresent = HRESULT(WINAPI*)(IDirect3DSwapChain9*, const RECT*, const RECT*, HWND, const RGNDATA*, DWORD);
using Reset = HRESULT(WINAPI*)(IDirect3DDevice9*, D3DPRESENT_PARAMETERS*);
using ResetEx = HRESULT(WINAPI*)(IDirect3DDevice9Ex*, D3DPRESENT_PARAMETERS*, D3DDISPLAYMODEEX*);
Present next_present = nullptr;
PresentEx next_present_ex = nullptr;
ChainPresent next_chain = nullptr;
Reset next_reset = nullptr;
ResetEx next_reset_ex = nullptr;

spice_sdk_d3d9_callback_func* render = nullptr;
std::recursive_mutex lock;
bool stopped = false, ready = false;
SPICE_SDK_D3D9_FRAME frame{};
/** Uma função do D3D9 pode chamar outra das nossas: só conta a primeira. */
thread_local bool inside = false;
struct Inside { bool first = !inside; Inside() { inside = true; } ~Inside() { if (first) inside = false; } };

template <class T> struct Held {
    T* it = nullptr;
    ~Held() { if (it) it->Release(); }
};

/** Põe a imagem final como destino do desenho e, no fim, tudo como o jogo tinha. O resto do estado é o ImGui que o repõe. */
struct Target {
    IDirect3DDevice9* device;
    Held<IDirect3DSurface9> colour[4], depth;
    D3DVIEWPORT9 view{};
    DWORD count = 0;
    bool ok = false;

    Target(IDirect3DDevice9* d, IDirect3DSurface9* back) : device(d) {
        D3DCAPS9 caps{};
        if (FAILED(device->GetDeviceCaps(&caps)) || FAILED(device->GetViewport(&view)) || FAILED(device->GetRenderTarget(0, &colour[0].it))) return;
        count = caps.NumSimultaneousRTs < std::size(colour) ? caps.NumSimultaneousRTs : static_cast<DWORD>(std::size(colour));
        for (DWORD i = 1; i < count; i++) device->GetRenderTarget(i, &colour[i].it);
        device->GetDepthStencilSurface(&depth.it);
        device->SetDepthStencilSurface(nullptr);
        for (DWORD i = 1; i < count; i++) device->SetRenderTarget(i, nullptr);
        ok = SUCCEEDED(device->SetRenderTarget(0, back));
    }
    ~Target() {
        if (!count) return;
        device->SetRenderTarget(0, colour[0].it);
        for (DWORD i = 1; i < count; i++) device->SetRenderTarget(i, colour[i].it);
        device->SetDepthStencilSurface(depth.it);
        device->SetViewport(&view);
    }
};

void paint(IDirect3DDevice9* device) {
    std::lock_guard hold(lock);
    if (stopped || (frame.device && frame.device != device)) return;
    Held<IDirect3DSurface9> back;
    D3DSURFACE_DESC size{};
    if (device->TestCooperativeLevel() != D3D_OK || FAILED(device->GetBackBuffer(0, 0, D3DBACKBUFFER_TYPE_MONO, &back.it)) || FAILED(back.it->GetDesc(&size))) return;
    if (!frame.device) {
        Held<IDirect3DSwapChain9> chain;
        D3DPRESENT_PARAMETERS shown{};
        D3DDEVICE_CREATION_PARAMETERS made{};
        if (SUCCEEDED(device->GetSwapChain(0, &chain.it))) chain.it->GetPresentParameters(&shown);
        device->GetCreationParameters(&made);
        frame.window = shown.hDeviceWindow ? shown.hDeviceWindow : made.hFocusWindow;
    }
    frame = {sizeof(frame), device, frame.window, size.Width, size.Height};
    Target target(device, back.it);
    if (!target.ok || FAILED(device->BeginScene())) return;
    if (!ready) render(SPICE_SDK_D3D9_READY, &frame, nullptr);
    ready = true;
    render(SPICE_SDK_D3D9_DRAW, &frame, nullptr);
    device->EndScene();
}

/** Antes de um reset, o que é nosso tem de ser largado, ou ele falha. */
void let_go(IDirect3DDevice9* device) {
    std::lock_guard hold(lock);
    if (!ready || frame.device != device) return;
    render(SPICE_SDK_D3D9_INVALIDATE, &frame, nullptr);
    ready = false;
}

HRESULT WINAPI on_present(IDirect3DDevice9* d, const RECT* from, const RECT* to, HWND window, const RGNDATA* dirty) {
    Inside here;
    if (here.first) paint(d);
    return next_present(d, from, to, window, dirty);
}
HRESULT WINAPI on_present_ex(IDirect3DDevice9Ex* d, const RECT* from, const RECT* to, HWND window, const RGNDATA* dirty, DWORD flags) {
    Inside here;
    if (here.first) paint(d);
    return next_present_ex(d, from, to, window, dirty, flags);
}
HRESULT WINAPI on_chain(IDirect3DSwapChain9* c, const RECT* from, const RECT* to, HWND window, const RGNDATA* dirty, DWORD flags) {
    Inside here;
    if (here.first) {
        // O segundo ecrã do jogo tem uma imagem própria: só interessa a principal.
        Held<IDirect3DDevice9> device;
        Held<IDirect3DSwapChain9> main;
        if (SUCCEEDED(c->GetDevice(&device.it)) && SUCCEEDED(device.it->GetSwapChain(0, &main.it)) && main.it == c) paint(device.it);
    }
    return next_chain(c, from, to, window, dirty, flags);
}
HRESULT WINAPI on_reset(IDirect3DDevice9* d, D3DPRESENT_PARAMETERS* how) {
    Inside here;
    if (here.first) let_go(d);
    return next_reset(d, how);
}
HRESULT WINAPI on_reset_ex(IDirect3DDevice9Ex* d, D3DPRESENT_PARAMETERS* how, D3DDISPLAYMODEEX* mode) {
    Inside here;
    if (here.first) let_go(d);
    return next_reset_ex(d, how, mode);
}

/** Cria um dispositivo pequeno e escondido, só para saber onde estão as funções. */
bool look(void* (&at)[5]) {
    const HMODULE d3d9 = LoadLibraryW(L"d3d9.dll");
    // Pedida assim, a função é a do D3D9 e não a do spice2x: ele não dá por este dispositivo.
    const auto create = d3d9 ? reinterpret_cast<decltype(&Direct3DCreate9Ex)>(reinterpret_cast<void*>(GetProcAddress(d3d9, "Direct3DCreate9Ex"))) : nullptr;
    Held<IDirect3D9Ex> d3d;
    if (!create || FAILED(create(D3D_SDK_VERSION, &d3d.it))) return false;
    const HWND window = CreateWindowExW(0, L"STATIC", L"", WS_POPUP, 0, 0, 16, 16, nullptr, nullptr, nullptr, nullptr);
    if (!window) return false;
    bool found = false;
    for (const auto type : {D3DDEVTYPE_HAL, D3DDEVTYPE_NULLREF}) {
        D3DPRESENT_PARAMETERS how{};
        how.Windowed = TRUE;
        how.SwapEffect = D3DSWAPEFFECT_DISCARD;
        how.BackBufferFormat = D3DFMT_UNKNOWN;
        how.BackBufferWidth = how.BackBufferHeight = 16;
        how.hDeviceWindow = window;
        Held<IDirect3DDevice9Ex> device;
        Held<IDirect3DSwapChain9> chain;
        if (FAILED(d3d.it->CreateDeviceEx(D3DADAPTER_DEFAULT, type, window, D3DCREATE_SOFTWARE_VERTEXPROCESSING | D3DCREATE_FPU_PRESERVE, &how, nullptr, &device.it))
            || FAILED(device.it->GetSwapChain(0, &chain.it))) continue;
        void** functions = *reinterpret_cast<void***>(device.it);
        at[0] = functions[DEVICE_PRESENT];
        at[1] = functions[DEVICE_PRESENT_EX];
        at[2] = (*reinterpret_cast<void***>(chain.it))[CHAIN_PRESENT];
        at[3] = functions[DEVICE_RESET];
        at[4] = functions[DEVICE_RESET_EX];
        found = true;
        break;
    }
    DestroyWindow(window);
    return found;
}
}

const char* start(spice_sdk_d3d9_callback_func* callback) {
    void* at[5]{};
    if (!look(at)) return "no D3D9 device";
    // O jogo passa a chamar funções deste DLL: não pode ser descarregado antes de o jogo fechar.
    HMODULE self = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN, reinterpret_cast<const wchar_t*>(&on_present), &self)) return "cannot stay loaded";
    render = callback;
    if (MH_Initialize() != MH_OK) return "hooks unavailable";
    const auto hook = [](void* target, auto mine, auto& next) {
        return MH_CreateHook(target, reinterpret_cast<void*>(mine), reinterpret_cast<void**>(&next)) == MH_OK;
    };
    // Ou todas ou nenhuma: sem o reset, mudar de resolução falhava.
    if (hook(at[0], on_present, next_present) && hook(at[1], on_present_ex, next_present_ex) && hook(at[2], on_chain, next_chain)
        && hook(at[3], on_reset, next_reset) && hook(at[4], on_reset_ex, next_reset_ex) && MH_EnableHook(MH_ALL_HOOKS) == MH_OK) return nullptr;
    MH_Uninitialize();
    return "cannot hook D3D9";
}

void stop() {
    std::lock_guard hold(lock);
    stopped = true;
}
}
