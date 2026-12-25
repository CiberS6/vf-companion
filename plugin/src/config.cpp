#include "config.h"

#include <windows.h>
#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <sstream>

namespace fs = std::filesystem;

namespace config {
const fs::path& folder() {
    static const fs::path path = [] {
        HMODULE self = nullptr;
        wchar_t name[MAX_PATH * 4]{};
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            reinterpret_cast<const wchar_t*>(&folder), &self);
        GetModuleFileNameW(self, name, static_cast<DWORD>(std::size(name)));
        fs::path out = fs::path(name).parent_path() / L"vfcompanion";
        std::error_code ignored;
        fs::create_directories(out, ignored);
        return out;
    }();
    return path;
}

std::string read_file(const fs::path& path, size_t most) {
    std::error_code error;
    const auto size = fs::file_size(path, error);
    if (error || size > most) return {};
    std::ifstream in(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), {}};
}

bool write_file(const fs::path& path, const std::string& text) {
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    out.write(text.data(), static_cast<std::streamsize>(text.size()));
    return out.good();
}

Options load() {
    Options o;
    std::istringstream in(read_file(folder() / L"config.ini", 4096));
    for (std::string line; std::getline(in, line);) {
        const auto at = line.find('=');
        if (at == std::string::npos) continue;
        const auto key = line.substr(0, at);
        const double value = std::atof(line.c_str() + at + 1);
        if (key == "Port" && value >= 1024 && value <= 65535) o.port = static_cast<int>(value);
        if (key == "Phone") o.lan = value != 0;
        if (key == "Updates") o.updates = value != 0;
        if (key == "OpenApp") o.app = value != 0;
        if (key == "Notices") o.notices = value != 0;
        if (key == "Open") o.open = value != 0;
        if (key == "Opacity") o.opacity = std::clamp(static_cast<float>(value), 0.3f, 1.0f);
    }
    return o;
}

void save(const Options& o) {
    std::ostringstream out;
    out << "Port=" << o.port << "\nPhone=" << (o.lan ? 1 : 0) << "\nOpacity=" << o.opacity << "\nOpen=" << (o.open ? 1 : 0) << "\nUpdates=" << (o.updates ? 1 : 0) << "\nOpenApp=" << (o.app ? 1 : 0) << "\nNotices=" << (o.notices ? 1 : 0) << "\n";
    write_file(folder() / L"config.ini", out.str());
}
}
