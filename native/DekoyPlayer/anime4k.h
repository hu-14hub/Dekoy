#pragma once
#include <mpv/client.h>
#include <windows.h>
#include <atomic>
#include <filesystem>
#include <cstdio>
#include <string>

namespace anime4k {
enum Preset { Off, Performance, Balanced, Quality, Ultra, Count };
inline constexpr const wchar_t* names[] = {L"Off", L"Performance", L"Balanced", L"Quality", L"Ultra"};
inline constexpr UINT changed = WM_APP + 5;

inline Preset initial() {
    wchar_t flag[32]{};
    auto n = GetEnvironmentVariableW(L"DEKOY_ANIME4K", flag, 32);
    if (!n || n >= 32) return Off;
    if (!wcscmp(flag, L"1")) return Balanced;
    for (int i = Performance; i < Count; ++i)
        if (!_wcsicmp(flag, names[i])) return static_cast<Preset>(i);
    return Off;
}

// Only the client thread calls mpv while the window thread presents frames.
inline bool apply(mpv_handle* mpv, Preset mode, bool startup) {
    std::string chain;
    if (mode != Off) {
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
        constexpr const char* sizes[] = {"", "S", "M", "L", "VL"};
        const std::string suffix = std::string(sizes[mode]) + ".glsl";
        const std::string files[] = {"Anime4K_Clamp_Highlights.glsl",
            "Anime4K_Restore_CNN_" + suffix, "Anime4K_Upscale_CNN_x2_" + suffix};
        for (const auto& name : files) {
            auto file = dir / name;
            std::error_code ec;
            if (!std::filesystem::is_regular_file(file, ec) || !std::filesystem::file_size(file, ec) || ec) {
                std::fprintf(stderr, "Anime4K unavailable: %s\n", name.c_str());
                return false;
            }
            if (!chain.empty()) chain += ';';
            auto path = file.u8string();
            chain.append(reinterpret_cast<const char*>(path.data()), path.size());
        }
    }
    int rc = startup ? mpv_set_option_string(mpv, "glsl-shaders", chain.c_str())
                     : mpv_set_property_string(mpv, "glsl-shaders", chain.c_str());
    if (rc < 0) std::fprintf(stderr, "Anime4K unavailable: %s\n", mpv_error_string(rc));
    return rc >= 0;
}

struct Controller {
    std::atomic<Preset> requested{initial()};
    Preset active = Off;

    void configure(mpv_handle* mpv) {
        // config=no disables mpv's default cache path. Keep D3D11 shader binaries
        // in the user profile so switching does not recompile them every session.
        std::wstring local(32768, 0);
        auto n = GetEnvironmentVariableW(L"LOCALAPPDATA", local.data(), static_cast<DWORD>(local.size()));
        if (n && n < local.size()) {
            local.resize(n);
            auto cache = std::filesystem::path(local) / L"Dekoy" / L"shader-cache";
            std::error_code ec;
            std::filesystem::create_directories(cache, ec);
            if (!ec) {
                auto path = cache.u8string();
                mpv_set_option_string(mpv, "gpu-shader-cache-dir", reinterpret_cast<const char*>(path.c_str()));
                mpv_set_option_string(mpv, "gpu-shader-cache", "yes");
            }
        }
        auto mode = requested.load();
        active = mode != Off && apply(mpv, mode, true) ? mode : Off;
        requested = active;
    }

    void update(mpv_handle* mpv, HWND hwnd) {
        auto mode = requested.load();
        if (mode == active) return;
        bool ok = apply(mpv, mode, false);
        if (ok) active = mode;
        else requested.compare_exchange_strong(mode, active);
        PostMessageW(hwnd, changed, active, ok);
    }
};
}
