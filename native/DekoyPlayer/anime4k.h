#pragma once
#include <mpv/client.h>
#include <windows.h>
#include <filesystem>
#include <cstdio>
#include <string>

namespace anime4k {
// Process-local opt-in. Never accept shader paths from a playback source.
inline bool configure(mpv_handle* mpv) {
    wchar_t flag[2]{};
    if (GetEnvironmentVariableW(L"DEKOY_ANIME4K", flag, 2) != 1 || flag[0] != L'1') return false;
    std::wstring exe(32768, 0);
    auto size = GetModuleFileNameW(nullptr, exe.data(), static_cast<DWORD>(exe.size()));
    if (!size || size >= exe.size()) return false;
    exe.resize(size);
    auto dir = std::filesystem::path(exe).parent_path();
#if defined(DEKOY_EMBEDDED) && !defined(DEKOY_PACKAGED)
    dir /= L"native/DekoyPlayer";
#endif
    dir /= L"Anime4K";
    if (dir.native().find(L';') != std::wstring::npos) return false;
    std::string chain;
    for (auto name : {"Anime4K_Clamp_Highlights.glsl", "Anime4K_Restore_CNN_M.glsl",
                      "Anime4K_Upscale_CNN_x2_M.glsl"}) {
        auto file = dir / name;
        std::error_code ec;
        if (!std::filesystem::is_regular_file(file, ec) || !std::filesystem::file_size(file, ec) || ec) {
            std::fprintf(stderr, "Anime4K unavailable: %s\n", name);
            return false;
        }
        if (!chain.empty()) chain += ';';
        auto path = file.u8string();
        chain.append(reinterpret_cast<const char*>(path.data()), path.size());
    }
    int rc = mpv_set_option_string(mpv, "glsl-shaders", chain.c_str());
    if (rc < 0) std::fprintf(stderr, "Anime4K unavailable: %s\n", mpv_error_string(rc));
    return rc >= 0;
}
}
