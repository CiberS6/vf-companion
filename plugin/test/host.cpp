// Faz de spice2x, sem o jogo: carrega o DLL, desenha 30 imagens, simula um reset e guarda uma captura.
// uso: host.exe vfcompanion.dll captura.bmp [segundos a correr antes da captura]
#include <windows.h>
#include <d3d9.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <initializer_list>
#include "spicesdk.h"

/** Como num spice2x anterior à versão 26-09-12: a janela tem de ser o plugin a desenhar. */
static const bool old = std::getenv("VFCOMPANION_TEST_OLD") != nullptr;
static spice_sdk_d3d9_callback_func* render;
static spice_sdk_destroy_callback_func* destroyed;
static bool problem = false;

static SPICE_SDK_STATUS_CODE __cdecl log_line(SPICE_SDK_LOG_LEVEL, const char* m, const char* t) { std::printf("%s: %s\n", m, t); if (std::strstr(t, "window problem")) problem = true; return SPICE_SDK_STATUS_SUCCESS; }
static SPICE_SDK_STATUS_CODE __cdecl avs(SPICE_SDK_AVS_INFO* i) { std::strcpy(i->model, "KFC"); std::strcpy(i->ext, "2026102700"); return SPICE_SDK_STATUS_SUCCESS; }
static SPICE_SDK_STATUS_CODE __cdecl reg(spice_sdk_d3d9_callback_func* f, void*) { render = f; return SPICE_SDK_STATUS_SUCCESS; }
/** Lista a fingir, que anda com o knob da direita: 1660, 1661, ... 1699, e volta ao início. */
static bool knob[2];
static int at = 0;
static void open_file(const char* path) { CloseHandle(CreateFileA(path, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_FLAG_DELETE_ON_CLOSE, nullptr)); }
static void turn() {
    static int wait = 0;
    if (knob[0] == knob[1] || ++wait % 5) return;
    at = (at + (knob[1] ? 1 : 39)) % 40;
    char name[40];
    std::snprintf(name, sizeof(name), "%d_teste_pre.s3v", 1660 + at);
    open_file(name);
}
static SPICE_SDK_STATUS_CODE __cdecl press(uint32_t id, bool on, float) { if (id == 12 || id == 13) knob[id - 12] = on; return SPICE_SDK_STATUS_SUCCESS; }
static SPICE_SDK_STATUS_CODE __cdecl held(uint32_t, bool* on, float*) { *on = false; return SPICE_SDK_STATUS_SUCCESS; }
static SPICE_SDK_STATUS_CODE __cdecl init(uint32_t version, spice_sdk_destroy_callback_func* d, void* out) {
    auto* v = static_cast<SPICE_SDK_V0*>(out);
    if (version != 0 || v->size != sizeof(*v)) return SPICE_SDK_STATUS_TOO_SMALL;
    destroyed = d;
    v->log = log_line; v->get_avs_info = avs; v->register_d3d9 = old ? nullptr : reg; v->set_button = press; v->get_button = held;
    return SPICE_SDK_STATUS_SUCCESS;
}
static bool save(IDirect3DDevice9* dev, UINT w, UINT h, const char* path) {
    IDirect3DSurface9 *back = nullptr, *copy = nullptr;
    D3DLOCKED_RECT r{};
    if (FAILED(dev->GetBackBuffer(0, 0, D3DBACKBUFFER_TYPE_MONO, &back)) || FAILED(dev->CreateOffscreenPlainSurface(w, h, D3DFMT_X8R8G8B8, D3DPOOL_SYSTEMMEM, &copy, nullptr))
        || FAILED(dev->GetRenderTargetData(back, copy)) || FAILED(copy->LockRect(&r, nullptr, D3DLOCK_READONLY))) return false;
    BITMAPINFOHEADER b{sizeof(b), static_cast<LONG>(w), -static_cast<LONG>(h), 1, 32};
    BITMAPFILEHEADER f{0x4D42, static_cast<DWORD>(sizeof(f) + sizeof(b) + w * h * 4), 0, 0, sizeof(f) + sizeof(b)};
    FILE* out = std::fopen(path, "wb");
    std::fwrite(&f, sizeof(f), 1, out); std::fwrite(&b, sizeof(b), 1, out);
    for (UINT y = 0; y < h; y++) std::fwrite(static_cast<char*>(r.pBits) + y * r.Pitch, w * 4, 1, out);
    std::fclose(out); copy->UnlockRect(); copy->Release(); back->Release();
    return true;
}

int main(int argc, char** argv) {
    if (argc < 3) return 2;
    const HMODULE dll = LoadLibraryA(argv[1]);
    const auto entry = dll ? reinterpret_cast<spice_sdk_entry_point_func*>(reinterpret_cast<void*>(GetProcAddress(dll, "spice_sdk_entry_point"))) : nullptr;
    if (!entry || !entry(init) || (!render && !old)) { std::printf("FALHOU: carregar (%lu)\n", GetLastError()); return 1; }

    if (old) render = [](SPICE_SDK_D3D9_EVENT, const SPICE_SDK_D3D9_FRAME*, void*) {};
    // VFCOMPANION_TEST_BIG: do tamanho do jogo, onde as letras são maiores.
    const UINT w = std::getenv("VFCOMPANION_TEST_BIG") ? 1080 : 540, h = w * 16 / 9;
    WNDCLASSA c{}; c.lpfnWndProc = DefWindowProcA; c.lpszClassName = "host"; RegisterClassA(&c);
    const HWND win = CreateWindowA("host", "", WS_POPUP, 0, 0, w, h, nullptr, nullptr, nullptr, nullptr);
    IDirect3D9* d3d = Direct3DCreate9(D3D_SDK_VERSION);
    D3DPRESENT_PARAMETERS p{}; p.Windowed = TRUE; p.SwapEffect = old ? D3DSWAPEFFECT_COPY : D3DSWAPEFFECT_DISCARD; p.BackBufferFormat = D3DFMT_X8R8G8B8; p.BackBufferWidth = w; p.BackBufferHeight = h; p.hDeviceWindow = win;
    IDirect3DDevice9* dev = nullptr;
    const auto create = [&](IDirect3D9* from) {
        for (UINT i = 0; from && !dev && i < from->GetAdapterCount(); i++) from->CreateDevice(i, D3DDEVTYPE_HAL, win, D3DCREATE_HARDWARE_VERTEXPROCESSING, &p, &dev);
    };
    if (!old) create(d3d);
    // Com o jogo aberto em ecrã inteiro, o D3D9 normal pode recusar e o 9Ex aceitar.
    IDirect3D9Ex* extended = nullptr;
    if (!dev && SUCCEEDED(Direct3DCreate9Ex(D3D_SDK_VERSION, &extended))) create(extended);
    if (!dev) {
        // Com o jogo em ecrã inteiro não há outro D3D9: dá para testar só o servidor.
        std::puts("FALHOU: D3D9 (o jogo esta aberto?)");
        if (argc > 3) Sleep(static_cast<DWORD>(std::atoi(argv[3])) * 1000);
        return 1;
    }

    SPICE_SDK_D3D9_FRAME f{sizeof(f), dev, win, w, h};
    // As três maneiras de um jogo mostrar a imagem. O que ele tinha escolhido tem de ficar como estava.
    bool kept = true;
    int shown = 0;
    const auto show = [&] {
        // Sem apresentar a imagem, o D3D9 vai guardando os desenhos e a memória sobe.
        if (!old) { dev->Present(nullptr, nullptr, nullptr, nullptr); return; }
        IDirect3DTexture9* texture = nullptr;
        IDirect3DSurface9 *mine = nullptr, *back = nullptr, *after = nullptr;
        IDirect3DSwapChain9* chain = nullptr;
        IDirect3DDevice9Ex* ex = nullptr;
        dev->CreateTexture(64, 64, 1, D3DUSAGE_RENDERTARGET, D3DFMT_X8R8G8B8, D3DPOOL_DEFAULT, &texture, nullptr);
        texture->GetSurfaceLevel(0, &mine);
        dev->GetRenderTarget(0, &back);
        dev->SetRenderTarget(0, mine);
        dev->SetRenderState(D3DRS_ALPHABLENDENABLE, FALSE);
        dev->QueryInterface(__uuidof(IDirect3DDevice9Ex), reinterpret_cast<void**>(&ex));
        HRESULT ok = S_OK;
        const int way = shown++ % 3;
        if (way == 1 && ex) ok = ex->PresentEx(nullptr, nullptr, nullptr, nullptr, 0);
        else if (way == 2 && SUCCEEDED(dev->GetSwapChain(0, &chain))) ok = chain->Present(nullptr, nullptr, nullptr, nullptr, 0);
        else ok = dev->Present(nullptr, nullptr, nullptr, nullptr);
        DWORD blend = 1;
        D3DVIEWPORT9 view{};
        dev->GetRenderTarget(0, &after);
        dev->GetRenderState(D3DRS_ALPHABLENDENABLE, &blend);
        dev->GetViewport(&view);
        kept = kept && SUCCEEDED(ok) && after == mine && !blend && view.Width == 64;
        dev->SetRenderTarget(0, back);
        for (IUnknown* it : std::initializer_list<IUnknown*>{after, back, mine, texture, chain, ex}) if (it) it->Release();
    };
    const auto frames = [&](int n) { for (int i = 0; i < n; i++) { MSG m; while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&m); dev->Clear(0, nullptr, D3DCLEAR_TARGET, 0xFF303840, 1, 0); dev->BeginScene(); turn(); render(SPICE_SDK_D3D9_DRAW, &f, nullptr); dev->EndScene(); show(); Sleep(8); } };
    render(SPICE_SDK_D3D9_READY, &f, nullptr);
    frames(30);
    // Como o jogo: abre a pré-escuta de um mapa e depois a chart. Um ficheiro que não existe não conta.
    for (const char* path : {"1660_teste_pre.s3v", "1660_teste_5m.vox"}) {
        open_file(path);
        CreateFileW(L"0001_nao_existe_pre.s3v", GENERIC_READ, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        frames(5);
    }
    // Fica na chart este tempo, para contar como jogada.
    if (const char* play = std::getenv("VFCOMPANION_TEST_PLAY")) frames((std::atoi(play) + 1) * 125);
    render(SPICE_SDK_D3D9_INVALIDATE, &f, nullptr);
    if (FAILED(dev->Reset(&p))) { std::puts("FALHOU: reset"); return 1; }
    render(SPICE_SDK_D3D9_READY, &f, nullptr);
    // De volta à escolha de músicas.
    open_file("1660_teste_pre.s3v");
    frames(argc > 3 ? std::atoi(argv[3]) * 60 : 30);
    if (const char* turns = std::getenv("VFCOMPANION_TEST_WHEEL")) { PostMessageW(win, WM_MOUSEWHEEL, MAKEWPARAM(0, WHEEL_DELTA * std::atoi(turns)), 0); frames(30); }
    const bool saved = save(dev, w, h, argv[2]);
    render(SPICE_SDK_D3D9_DESTROY, &f, nullptr);
    destroyed();
    std::printf("musica final: %d, knob largado: %d\n", 1660 + at, !knob[0] && !knob[1]);
    const ULONG left = dev->Release();
    std::printf("captura %s, referencias por libertar: %lu\n", saved ? "guardada" : "FALHOU", left);
    if (old) {
        // A janela guarda uma referência até o jogo fechar.
        std::printf("spice2x antigo: estado do jogo %s\n", kept ? "intacto" : "ESTRAGADO");
        return saved && kept && !problem ? 0 : 1;
    }
    return saved && left == 0 && !problem ? 0 : 1;
}
