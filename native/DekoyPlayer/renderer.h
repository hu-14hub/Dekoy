#pragma once
#include <d3d11.h>
#include <dxgi1_3.h>
#include <wrl/client.h>
#include <mpv/render.h>
#include <mpv/render_d3d11.h>
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace video {
using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;
constexpr UINT updateMessage = WM_APP + 1;

struct DeviceLost : std::runtime_error { using runtime_error::runtime_error; };

inline void checkDX(HRESULT hr, const char* operation) {
    if (SUCCEEDED(hr)) return;
    char text[128];
    std::snprintf(text, sizeof(text), "%s failed (0x%08lX)", operation, static_cast<unsigned long>(hr));
    if (hr == DXGI_ERROR_DEVICE_REMOVED || hr == DXGI_ERROR_DEVICE_RESET ||
        hr == DXGI_ERROR_DEVICE_HUNG || hr == DXGI_ERROR_DRIVER_INTERNAL_ERROR)
        throw DeviceLost(text);
    throw std::runtime_error(text);
}

struct Metrics {
    Clock::time_point previous{};
    std::vector<double> intervals;
    unsigned long long firstHash = 0;
    bool changingPixels = false;
    unsigned presents = 0, resizes = 0, occluded = 0;
    void presented(HRESULT status, bool newFrame) {
        ++presents;
        if (status == DXGI_STATUS_OCCLUDED) ++occluded;
        if (!newFrame) return;
        auto now = Clock::now();
        if (previous != Clock::time_point{})
            intervals.push_back(std::chrono::duration<double, std::milli>(now - previous).count());
        previous = now;
    }
    bool report(double fps) {
        if (intervals.empty() || !(fps > 0)) return false;
        std::sort(intervals.begin(), intervals.end());
        const auto n = intervals.size();
        const double nominal = 1000 / fps;
        const double median = intervals[n/2], p95 = intervals[(n-1)*95/100];
        std::printf("presents=%u occluded=%u resizes=%u intervals=%zu source_fps=%.3f "
                    "median_ms=%.2f p95_ms=%.2f max_ms=%.2f\n",
                    presents, occluded, resizes, n, fps, median, p95, intervals.back());
        return n >= 20 && median > nominal * 0.5 && median < nominal * 1.5 && p95 < nominal * 2;
    }
};

} // namespace video
#include "overlay.h"
#include "gpu-timer.h"
namespace video {
// Only the window thread touches the immediate context and the swap chain.
class Renderer {
    HWND window;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> immediate;
    ComPtr<IDXGISwapChain1> chain;
    ComPtr<ID3D11Texture2D> backBuffer;
    std::unique_ptr<mpv_render_context, decltype(&mpv_render_context_free)> context{nullptr, mpv_render_context_free};
    UINT width = 0, height = 0;
    ui::Canvas canvas;
    Metrics* metrics;
    GpuTimer timer;
    mpv_handle* clockSource;
    Clock::time_point nextQuery{};
    bool pendingAuto=false;

    void resize(UINT w, UINT h) {
        if (backBuffer && width == w && height == h) return;
        if (backBuffer) {
            canvas.detach();
            immediate->ClearState();
            backBuffer.Reset();
            checkDX(chain->ResizeBuffers(0, w, h, DXGI_FORMAT_UNKNOWN, 0), "ResizeBuffers");
            if (metrics) ++metrics->resizes;
        }
        checkDX(chain->GetBuffer(0, IID_PPV_ARGS(backBuffer.GetAddressOf())), "GetBuffer");
        if (overlay) canvas.attach(backBuffer.Get());
        width = w;
        height = h;
    }

    // Read back only in automated tests, never during normal playback.
    unsigned long long sampleTexture() {
        D3D11_TEXTURE2D_DESC desc{};
        backBuffer->GetDesc(&desc);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        desc.BindFlags = desc.MiscFlags = 0;
        ComPtr<ID3D11Texture2D> staging;
        checkDX(device->CreateTexture2D(&desc, nullptr, &staging), "Create readback");
        immediate->CopyResource(staging.Get(), backBuffer.Get());
        D3D11_MAPPED_SUBRESOURCE data{};
        checkDX(immediate->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &data), "Read back video");
        unsigned long long hash = 1;
        for (UINT y = 0; y < height; y += 8) {
            auto row = reinterpret_cast<const UINT*>(static_cast<const BYTE*>(data.pData) + y * data.RowPitch);
            for (UINT x = 0; x < width; x += 8) hash = hash * 31 + (row[x] & 0x00ffffff);
        }
        immediate->Unmap(staging.Get(), 0);
        return hash;
    }

public:
    ui::Overlay* overlay = nullptr;
    anime4k::Controller* enhancement=nullptr;
    unsigned queryCount=0;
    bool checkPixels = false;
    bool testPresets = false;
    Renderer(HWND hwnd, mpv_handle* mpv, Metrics* stats) : window(hwnd), metrics(stats), clockSource(mpv) {
        // Do not use SINGLETHREADED. The hardware decoder shares this device.
        checkDX(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
            nullptr, 0, D3D11_SDK_VERSION, &device, nullptr, &immediate), "D3D11CreateDevice");
        ComPtr<IDXGIDevice1> dxgi;
        ComPtr<IDXGIAdapter> adapter;
        ComPtr<IDXGIFactory2> factory;
        checkDX(device.As(&dxgi), "DXGI device");
        checkDX(dxgi->SetMaximumFrameLatency(1), "Frame latency");
        checkDX(dxgi->GetAdapter(&adapter), "GetAdapter");
        checkDX(adapter->GetParent(IID_PPV_ARGS(factory.GetAddressOf())), "DXGI factory");
        DXGI_SWAP_CHAIN_DESC1 desc{};
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = 1;
        desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount = 2;
        desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
        checkDX(factory->CreateSwapChainForHwnd(device.Get(), hwnd, &desc, nullptr, nullptr, &chain),
                "CreateSwapChainForHwnd");
        checkDX(factory->MakeWindowAssociation(hwnd, DXGI_MWA_NO_ALT_ENTER), "MakeWindowAssociation");
        mpv_d3d11_init_params init{device.Get()};
        char api[] = MPV_RENDER_API_TYPE_D3D11;
        mpv_render_param params[] = {
            {MPV_RENDER_PARAM_API_TYPE, api},
            {MPV_RENDER_PARAM_D3D11_INIT_PARAMS, &init}, {}
        };
        mpv_render_context* ctx = nullptr;
        int rc = mpv_render_context_create(&ctx, mpv, params);
        if (rc < 0) throw std::runtime_error(std::string("D3D11 render context: ") + mpv_error_string(rc));
        context.reset(ctx);
        mpv_render_context_set_update_callback(ctx, [](void* target) {
            PostMessageW(static_cast<HWND>(target), updateMessage, 0, 0);
        }, hwnd);
    }

    ~Renderer() {
        mpv_render_context_set_update_callback(context.get(), nullptr, nullptr);
        context.reset();
        canvas.reset();
        immediate->ClearState();
        backBuffer.Reset();
        chain.Reset();
        immediate->Flush();
    }

    void draw(bool redraw) {
        auto* ctx = context.get();
        const bool frame = (mpv_render_context_update(ctx) & MPV_RENDER_UPDATE_FRAME) != 0;
        if (!frame && !redraw) return;
        RECT area{};
        GetClientRect(window, &area);
        int skip = IsIconic(GetAncestor(window,GA_ROOT)) || area.right <= 0 || area.bottom <= 0;
        if (skip && !frame) return;
        if (!skip) resize(area.right, area.bottom);
        bool measuring=false;
        mpv_render_frame_info info{};
        const bool automatic=enhancement && enhancement->requested==anime4k::Automatic;
        const bool stats=overlay && overlay->statistics;
        if (automatic) enhancement->surface=skip ? 0 : (uint64_t(width)<<32)|height;
        const bool adaptive=automatic && enhancement->needsTiming;
        bool fresh=false;
        if (stats || adaptive) {
            auto now=Clock::now();
            if (auto us=timer.poll(immediate.Get())) {
                if (adaptive && pendingAuto) enhancement->gpuUs=us;
                if (stats) overlay->timing.sample(us);
            }
            if (!skip && frame && (stats || now>=nextQuery) &&
                mpv_render_context_get_info(ctx,{MPV_RENDER_PARAM_NEXT_FRAME_INFO,&info})>=0 &&
                (info.flags & MPV_RENDER_FRAME_INFO_PRESENT) &&
                !(info.flags & (MPV_RENDER_FRAME_INFO_REDRAW|MPV_RENDER_FRAME_INFO_REPEAT))) {
                fresh=true;
                if (now>=nextQuery && info.target_time<=mpv_get_time_ns(clockSource)+100000000 &&
                    timer.begin(device.Get(),immediate.Get())) {
                    measuring=true;
                    pendingAuto=adaptive;
                    ++queryCount;
                    nextQuery=now+std::chrono::milliseconds(adaptive?70:200);
                }
            }
        }
        int block=measuring?0:1;
        mpv_d3d11_fbo target{backBuffer.Get()};
        mpv_render_param params[] = {
            {MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &block},
            {MPV_RENDER_PARAM_SKIP_RENDERING, &skip},
            {MPV_RENDER_PARAM_D3D11_FBO, &target}, {}
        };
        // Keep the presentation wait outside GPU timestamps on sampled frames.
        int rc = mpv_render_context_render(ctx, params);
        if (measuring) {
            timer.end(immediate.Get());
            // Submit the end timestamp before sleeping, without waiting for completion.
            immediate->Flush();
            // Bundled mpv 0.42 returns nanoseconds here despite render.h mentioning us.
            auto delay=info.target_time-mpv_get_time_ns(clockSource);
            if (delay>0 && rc>=0) std::this_thread::sleep_for(std::chrono::nanoseconds(delay));
        }
        if (rc < 0) {
            checkDX(device->GetDeviceRemovedReason(), "D3D11 device");
            throw std::runtime_error(std::string("Render: ") + mpv_error_string(rc));
        }
        if (!skip) {
            if (checkPixels && metrics->presents == 10) metrics->firstHash = sampleTexture();
            if (checkPixels && metrics->presents == 16) metrics->changingPixels = sampleTexture() != metrics->firstHash;
            if (testPresets && metrics->presents % 24 == 0 && metrics->presents >= 24 && metrics->presents <= 24*(anime4k::Count+1)) {
                std::printf("preset_sample=%llu\n", sampleTexture());
                if (metrics->presents < 24*(anime4k::Count+1)) PostMessageW(window, WM_KEYDOWN, VK_F5, 0);
            }
            if (overlay) overlay->draw(canvas,width,height);
            HRESULT status = chain->Present(1, 0);
            checkDX(status, "Present");
            if (stats && fresh && status==S_OK) overlay->timing.present();
            if (metrics) metrics->presented(status, frame);
        }
        mpv_render_context_report_swap(ctx);
    }
};
} // namespace video
