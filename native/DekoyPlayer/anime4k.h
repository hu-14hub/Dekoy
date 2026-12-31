#pragma once
#include <mpv/client.h>
#include <windows.h>
#include <atomic>
#include "adaptive.h"
#include <filesystem>
#include <cstdio>
#include <string>

namespace anime4k {
inline constexpr const wchar_t* names[] = {L"Off", L"Performance", L"Balanced", L"Quality", L"Ultra", L"Automatic"};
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
    if (mode>=Automatic) return false;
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
        const std::string files[] = {"Dekoy_Refine.glsl", "Anime4K_Clamp_Highlights.glsl",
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
    Preset active = Off; // selected mode, client thread only after configuration
    std::atomic<Preset> effective{Off};
    std::atomic<uint64_t> surface{0};
    std::atomic<unsigned> gpuUs{0};
    std::atomic<bool> needsTiming{false};
    Adaptive policy;
    Video candidate{};
    unsigned stable=0, samples=0, switches=0;
    double peakMs=0;
    bool diagnostics=false;
    Preset limit=Ultra;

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
        active = mode==Automatic || (mode!=Off && apply(mpv,mode,true)) ? mode : Off;
        effective=active==Automatic ? Off : active;
        policy={};
        candidate={};
        stable=0;
        limit=Ultra;
        gpuUs=0;
        needsTiming=false;
        requested = active;
    }

    void update(mpv_handle* mpv, HWND hwnd) {
        auto mode = requested.load();
        if (mode == active) return;
        bool ok = mode==Automatic || effective==mode || apply(mpv,mode,false);
        if (ok) {
            active=mode;
            needsTiming=false;
            if (mode!=Automatic) effective=mode;
            else {
                candidate={};
                policy={};
                stable=0;
                limit=Ultra;
                gpuUs=0;
            }
        }
        else requested.compare_exchange_strong(mode, active);
        PostMessageW(hwnd, changed, active, ok);
    }

    void adapt(mpv_handle* mpv,double time) {
        if (active!=Automatic || requested!=Automatic) return;
        auto viewport=surface.load();
        auto number=[&](const char* name,double fallback=0.) {
            double value=0;
            return mpv_get_property(mpv,name,MPV_FORMAT_DOUBLE,&value)>=0 && std::isfinite(value) ? value : fallback;
        };
        auto flag=[&](const char* name) {
            int value=0;
            return mpv_get_property(mpv,name,MPV_FORMAT_FLAG,&value)>=0 && value;
        };
        double fps=number("container-fps",30)*number("speed",1);
        Video input{int(number("dwidth")),int(number("dheight")),int(viewport>>32),int(viewport&0xffffffff),
                    std::clamp(std::round(fps),1.,240.)};
        double ms=gpuUs.exchange(0)/1000.;
        if (!viewport || input.width<=0 || input.height<=0) return;
        if (candidate!=input) { candidate=input; stable=0; }
        if (stable<2) { ++stable; return; }
        if (policy.video!=input) policy.reset(input);
        needsTiming=input.ceiling()!=Off;
        bool hold=flag("pause") || flag("paused-for-cache") || flag("seeking");
        if (ms && !hold) { ++samples; peakMs=std::max(peakMs,ms); }
        policy.observe(time,int64_t(number("frame-drop-count",-1)),ms,hold);
        auto next=std::min(policy.target,limit);
        if (next==effective) return;
        while (requested==Automatic && next!=effective) {
            if (apply(mpv,next,false)) {
                effective=next;
                ++switches;
                if (diagnostics) std::printf("auto source=%dx%d surface=%dx%d fps=%.0f tier=%d gpu_ms=%.3f\n",
                    input.width,input.height,input.outputWidth,input.outputHeight,input.fps,int(next),ms);
                return;
            }
            if (next==Off) return;
            limit=next=static_cast<Preset>(next-1);
            policy.target=next;
        }
    }
};
}
