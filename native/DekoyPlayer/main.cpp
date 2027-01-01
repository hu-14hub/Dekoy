#define _WIN32_WINNT 0x0A00
#define WINVER 0x0A00
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <mpv/client.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <exception>
#include <memory>
#include <stdexcept>
#include <string>

#include <thread>
#include <vector>
#ifdef DEKOY_EMBEDDED
#include "../Desktop/playback.h"
#endif

namespace {

constexpr wchar_t windowClass[] = L"DekoyPlayer";
using Player = std::unique_ptr<mpv_handle, decltype(&mpv_terminate_destroy)>;

void check(int result, const char* action) {
    if (result < 0)
        throw std::runtime_error(std::string(action) + ": " + mpv_error_string(result));
}

std::string property(mpv_handle* mpv, const char* key) {
    std::unique_ptr<char, decltype(&mpv_free)> value(mpv_get_property_string(mpv, key), mpv_free);
    return value ? value.get() : "unavailable";
}

} // namespace
#include "bridge.h"
#include "renderer.h"
#include "anime4k.h"
namespace {
// Sample playback clocks only in the automated, muted smoke test.
struct Probe {
    double first = -1, last = -1, peakSync = 0;
    int samples = 0;
    bool video = false, audio = false;
    std::string decoder, output, audioOutput;

    void sample(mpv_handle* mpv) {
        double time = 0, sync = 0;
        if (mpv_get_property(mpv, "time-pos", MPV_FORMAT_DOUBLE, &time) < 0 || time < 0.25)
            return;
        if (first < 0) first = time;
        last = time;
        if (property(mpv, "vo-configured") == "yes") {
            video = true;
            output = property(mpv, "current-vo");
            decoder = property(mpv, "hwdec-current");
        }
        if (mpv_get_property(mpv, "avsync", MPV_FORMAT_DOUBLE, &sync) >= 0 && std::isfinite(sync)) {
            audioOutput = property(mpv, "current-ao");
            audio = audioOutput != "unavailable" && audioOutput != "null";
            peakSync = std::max(peakSync, std::abs(sync));
            ++samples;
        }
    }

    bool report(bool eof) const {
        std::printf("eof=%d video=%d vo=%s hwdec=%s audio=%d ao=%s elapsed=%.3f samples=%d peak_avsync=%.4f\n",
                    eof, video, output.c_str(), decoder.c_str(), audio, audioOutput.c_str(),
                    last - first, samples, peakSync);
        return eof && video && audio && last-first >= 1.5 && samples >= 8 && peakSync < 0.15;
    }
};

constexpr UINT clientDone = WM_APP + 2;
constexpr UINT repaint = WM_APP + 3;

struct Window {
    HWND host = nullptr;
    ui::Overlay overlay;
    bool testPresets = false;
    unsigned switches = 0;
    Bridge bridge;
    bool done = false;
    video::Renderer* renderer = nullptr;
    std::exception_ptr failure;
    bool fullscreen = false;
    WINDOWPLACEMENT placement{};
    LONG_PTR style = 0;
    bool exercise = false;
    unsigned transitions = 0;
    unsigned step = 0;
    RECT saved{};
    video::Clock::time_point nextStep{};
    void exerciseWindow(HWND hwnd) {
        RECT bounds{};
        switch (++step) {
        case 1:
            // Exercise the production error path without resetting the machine's GPU.
            video::checkDX(DXGI_ERROR_DEVICE_RESET, "Simulated device reset");
            break;
        case 2:
            if (!SetWindowPos(hwnd, nullptr, 0, 0, 700, 444, SWP_NOZORDER | SWP_NOMOVE | SWP_NOACTIVATE))
                throw std::runtime_error("Resize test failed");
            GetWindowRect(hwnd, &saved);
            break;
        case 3:
            PostMessageW(hwnd, WM_KEYDOWN, VK_F11, 0);
            break;
        case 4: {
            MONITORINFO monitor{};
            monitor.cbSize = sizeof(monitor);
            GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor);
            GetWindowRect(hwnd, &bounds);
            if (!fullscreen || !EqualRect(&bounds, &monitor.rcMonitor))
                throw std::runtime_error("Fullscreen bounds test failed");
            PostMessageW(hwnd, WM_KEYDOWN, VK_ESCAPE, 0);
            break;
        }
        case 5:
            GetWindowRect(hwnd, &bounds);
            if (fullscreen || !EqualRect(&saved, &bounds))
                throw std::runtime_error("Window placement test failed");
            break;
        }
    }

    LONG_PTR normalStyle=0;
    WINDOWPLACEMENT normalPlacement{};
    void pictureInPicture(HWND hwnd,bool enable) {
        if (enable==overlay.pip) return;
        if (enable) {
            if (fullscreen) toggle(hwnd);
            MONITORINFO monitor{};
            monitor.cbSize=sizeof(monitor);
            if (!GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&monitor)) return;
            auto r=monitor.rcWork;
            // Open at 480 x 270, leaving a 20 px inset on small work areas.
            const int width=std::clamp(std::min(r.right-r.left-40,(r.bottom-r.top-40)*16/9),320L,480L);
            const int height=width*9/16;
            normalStyle=GetWindowLongPtrW(hwnd,GWL_STYLE);
            if (host) {
                if (!SetParent(hwnd,nullptr)) return;
            } else {
                normalPlacement.length=sizeof(normalPlacement);
                if (!GetWindowPlacement(hwnd,&normalPlacement)) return;
                if (IsZoomed(hwnd)) ShowWindow(hwnd,SW_RESTORE);
            }
            overlay.setPip(true);
            SetWindowLongPtrW(hwnd,GWL_STYLE,WS_POPUP|WS_THICKFRAME|WS_CLIPCHILDREN|(normalStyle&WS_VISIBLE));
            SetWindowPos(hwnd,HWND_TOPMOST,r.right-width-20,r.bottom-height-20,width,height,SWP_FRAMECHANGED);
        } else {
            overlay.setPip(false);
            SetWindowRgn(hwnd,nullptr,FALSE);
            SetWindowPos(hwnd,HWND_NOTOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);
            SetWindowLongPtrW(hwnd,GWL_STYLE,normalStyle);
            if (host) {
                if (IsIconic(host)) ShowWindow(host,SW_RESTORE);
                SetParent(hwnd,host);
                SetForegroundWindow(host);
            } else SetWindowPlacement(hwnd,&normalPlacement);
            SetWindowPos(hwnd,nullptr,0,0,0,0,SWP_FRAMECHANGED|SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER);
        }
#ifdef DEKOY_EMBEDDED
        desktopSurface(host,hwnd);
#endif
        SetFocus(hwnd);
        PostMessageW(hwnd,repaint,0,0);
    }
    void toggle(HWND hwnd) {
        if (overlay.pip) pictureInPicture(hwnd,false);
#ifdef DEKOY_EMBEDDED
        fullscreen = !fullscreen;
        desktopFullscreen(host,fullscreen);
        overlay.fullscreen = fullscreen;
        bridge.fullscreen = fullscreen;
        return;
#endif
        if (!fullscreen) {
            placement.length = sizeof(placement);
            MONITORINFO info{};
            info.cbSize = sizeof(info);
            if (!GetWindowPlacement(hwnd, &placement) ||
                !GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &info))
                throw std::runtime_error("Cannot read monitor bounds");
            style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            fullscreen = true;
            SetWindowLongPtrW(hwnd, GWL_STYLE, (style & ~WS_OVERLAPPEDWINDOW) | WS_POPUP);
            const RECT& r = info.rcMonitor;
            if (!SetWindowPos(hwnd, HWND_TOP, r.left, r.top, r.right-r.left, r.bottom-r.top,
                              SWP_NOACTIVATE | SWP_FRAMECHANGED))
                throw std::runtime_error("Cannot enter fullscreen");
        } else {
            fullscreen = false;
            SetWindowLongPtrW(hwnd, GWL_STYLE, style);
            if (!SetWindowPlacement(hwnd, &placement) ||
                !SetWindowPos(hwnd, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE |
                              SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED))
                throw std::runtime_error("Cannot restore window");
        }
        overlay.fullscreen = fullscreen;
        bridge.fullscreen = fullscreen;
        ++transitions;
    }
};

LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_NCCREATE)
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(
            reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto* state = reinterpret_cast<Window*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (!state) return DefWindowProcW(hwnd, msg, w, l);
    try {
        if (msg == anime4k::changed && w < anime4k::Count) {
            if (state->testPresets) {
                if (!l || w != (state->switches+1) % anime4k::Count)
                    throw std::runtime_error("Preset switch failed");
                ++state->switches;
            } else {
                state->overlay.presetChanged(static_cast<anime4k::Preset>(w),l!=0);
            }
            PostMessageW(hwnd, repaint, 0, 0);
            return 0;
        }
        if (state->renderer && msg == WM_KEYDOWN && !(l & (1L << 30))) {
            auto& preset = state->overlay.enhancement.requested;
            if (w == VK_F5) {
                preset = static_cast<anime4k::Preset>((preset.load()+1) % anime4k::Count);
                return 0;
            }
            if (w >= '0' && w <= '5' && GetKeyState(VK_CONTROL) < 0) {
                preset = static_cast<anime4k::Preset>(w-'0');
                return 0;
            }
        }
        if (state->overlay.pip) {
            // Retain the native sizing loop, but draw video right to the edges.
            if (msg==WM_NCCALCSIZE) return 0;
            if (msg==WM_NCHITTEST) {
                RECT r{};
                GetWindowRect(hwnd,&r);
                int x=GET_X_LPARAM(l),y=GET_Y_LPARAM(l);
                bool left=x<r.left+7,right=x>=r.right-7;
                if (y<r.top+7) return left?HTTOPLEFT:right?HTTOPRIGHT:HTTOP;
                if (y>=r.bottom-7) return left?HTBOTTOMLEFT:right?HTBOTTOMRIGHT:HTBOTTOM;
                return left?HTLEFT:right?HTRIGHT:HTCLIENT;
            }
            if (msg==WM_SIZING) {
                auto& r=*reinterpret_cast<RECT*>(l);
                LONG width=std::max(320L,(w==WMSZ_TOP||w==WMSZ_BOTTOM)?(r.bottom-r.top)*16/9:r.right-r.left);
                if (w==WMSZ_LEFT||w==WMSZ_TOPLEFT||w==WMSZ_BOTTOMLEFT) r.left=r.right-width;
                else r.right=r.left+width;
                if (w==WMSZ_TOP||w==WMSZ_TOPLEFT||w==WMSZ_TOPRIGHT) r.top=r.bottom-width*9/16;
                else r.bottom=r.top+width*9/16;
                return TRUE;
            }
            if (msg==WM_SIZE && w!=SIZE_MINIMIZED) {
                auto region=CreateRoundRectRgn(0,0,LOWORD(l)+1,HIWORD(l)+1,24,24);
                if (region && !SetWindowRgn(hwnd,region,TRUE)) DeleteObject(region);
            }
        }
        if (state->renderer && state->renderer->overlay) {
            auto& ui=state->overlay;
            if (msg==WM_SETCURSOR && LOWORD(l)==HTCLIENT && ui.hidden()) {
                SetCursor(nullptr);
                return TRUE;
            }
            if ((msg==WM_KEYDOWN && (!(l & (1L<<30)) || w==VK_OEM_4 || w==VK_OEM_6) && ui.key(hwnd,w)) || ui.pointer(hwnd,msg,w,l)) {
                PostMessageW(hwnd,repaint,0,0);
                return 0;
            }
        }
        switch (msg) {
        case WM_GETMINMAXINFO:
            reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize=state->overlay.pip?POINT{320,180}:POINT{560,350};
            return 0;
        case WM_DROPFILES: {
            auto drop=reinterpret_cast<HDROP>(w);
            wchar_t path[32768]{};
            DragQueryFileW(drop,0,path,std::size(path));
            DragFinish(drop);
            state->overlay.loadSub(path);
            PostMessageW(hwnd,repaint,0,0);
            return 0;
        }
        case WM_APP + 6:
            state->pictureInPicture(hwnd,!state->overlay.pip);
            return 0;
        case WM_APP + 4:
            if (state->fullscreen != (w != 0)) state->toggle(hwnd);
            return 0;
        case WM_CLOSE:
        case clientDone:
            state->done = true;
            return 0;
        case WM_SYSKEYDOWN:
        case WM_KEYDOWN:
            if (l & (1L << 30)) break;
            if (w == VK_F11 || (w == VK_RETURN && (l & (1L << 29))) ||
                (w == VK_ESCAPE && state->fullscreen)) {
                state->toggle(hwnd);
                return 0;
            }
            if (w == VK_ESCAPE && state->overlay.pip) { state->pictureInPicture(hwnd,false); return 0; }
            if (w == VK_ESCAPE) { state->done = true; return 0; }
            break;
        case WM_LBUTTONDBLCLK:
            state->toggle(hwnd);
            return 0;
        case WM_DPICHANGED: {
            const auto& r = *reinterpret_cast<RECT*>(l);
            if (!state->fullscreen)
                SetWindowPos(hwnd, nullptr, r.left, r.top, r.right-r.left, r.bottom-r.top,
                             SWP_NOACTIVATE | SWP_NOZORDER);
            return 0;
        }
        case WM_ERASEBKGND:
            if (state->renderer) return 1;
            break;
        case WM_PAINT:
            ValidateRect(hwnd, nullptr);
            PostMessageW(hwnd, repaint, 0, 0);
            return 0;
        case WM_SIZE:
            PostMessageW(hwnd, repaint, 0, 0);
            return 0;
        case video::updateMessage:
        case repaint:
            if (state->renderer && !state->failure) {
                // Coalesce pointer, paint and resize invalidations into one presentation.
                MSG extra{};
                bool redraw=msg==repaint;
                while (PeekMessageW(&extra,hwnd,repaint,repaint,PM_REMOVE)) redraw=true;
                // A single update consumes all pending mpv frame notifications.
                while (PeekMessageW(&extra,hwnd,video::updateMessage,video::updateMessage,PM_REMOVE)) {}
                state->renderer->draw(redraw);
                if (state->exercise && state->step < 5 && video::Clock::now() >= state->nextStep) {
                    state->nextStep = video::Clock::now() + std::chrono::milliseconds(850);
                    state->exerciseWindow(hwnd);
                }
            }
            return 0;
        }
    } catch (...) {
        state->failure = std::current_exception();
        state->done = true;
        return 0;
    }
    return DefWindowProcW(hwnd, msg, w, l);
}

struct Client {
    audio::Mono mono;
    audio::Speech speech;
    Probe probe;
    double fps = 0;
    double position = 0;
    bool eof = false;
    std::exception_ptr failure;

    void run(std::stop_token stop, hdr::State& color, anime4k::Controller& enhancement, Bridge& bridge, ui::Mailbox& mailbox, HWND hwnd, mpv_handle* mpv,
             const std::filesystem::path& path, bool test) {
        try {
            const auto file = path.u8string();
            const char* input = bridge.stream.empty() ?
                reinterpret_cast<const char*>(file.c_str()) : bridge.stream.c_str();
            if (!test) { mailbox.watch(mpv); mono.start(); speech.start(mono); }
            const char* args[] = {"loadfile", input, "replace", nullptr};
            check(mpv_command_async(mpv, 1, args), "loadfile");
            bool skippedOpening=false, skippedEnding=false;
            hdr::Client hdrClient;
            auto next = video::Clock::now();
            while (!stop.stop_requested()) {
                enhancement.update(mpv, hwnd);
                if (bridge.enabled && !bridge.poll(mpv, hwnd)) break;
                if (!test && mailbox.dispatch(mpv,bridge.volumePreference)) next=video::Clock::now();
                bridge.volumePreference.flush();
                if (!bridge.subtitleToken.empty()) {
                    mailbox.attachArabic(mpv,bridge.subtitleToken,bridge.animeTosho,bridge.subdl,bridge.subsource,bridge.wyzie);
                    bridge.subtitleToken.clear();
                }
                for (const auto& [name,token]:bridge.alternatives)
                    mailbox.attachArabic(mpv,token,name=="animetosho",name=="subdl",name=="subsource",name=="wyzie",true);
                bridge.alternatives.clear();
                mailbox.searchStatus(bridge.searchReady,bridge.searchDone);
                auto* event = mpv_wait_event(mpv, test ? .1 : .03);
                if (!test && event->event_id==MPV_EVENT_FILE_LOADED) bridge.cues.readChapters(mpv);
                if (event->event_id==MPV_EVENT_PROPERTY_CHANGE || event->event_id==MPV_EVENT_FILE_LOADED)
                    mailbox.changed();
                if (event->event_id==MPV_EVENT_VIDEO_RECONFIG || event->event_id==MPV_EVENT_FILE_LOADED)
                    hdrClient.update(mpv,hwnd,color);
                if (event->event_id==MPV_EVENT_SEEK) next=video::Clock::now();
                if (event->event_id == MPV_EVENT_COMMAND_REPLY) check(event->error, "loadfile");
                if (event->event_id == MPV_EVENT_SHUTDOWN) break;
                if (event->event_id == MPV_EVENT_END_FILE) {
                    auto* end = static_cast<mpv_event_end_file*>(event->data);
                    if (end->reason == MPV_END_FILE_REASON_REDIRECT) continue;
                    if (end->reason == MPV_END_FILE_REASON_ERROR) check(end->error, "playback");
                    eof = end->reason == MPV_END_FILE_REASON_EOF;
                    break;
                }
                if (video::Clock::now() >= next) {
                    next = video::Clock::now() + std::chrono::milliseconds(test ? 90 : 110);
                    double t = 0;
                    if (mpv_get_property(mpv, "time-pos", MPV_FORMAT_DOUBLE, &t) >= 0) {
                        position = t;
                        hdrClient.update(mpv,hwnd,color);
                        enhancement.adapt(mpv,t);
                        if (!test) {
                            const auto& current=mailbox.publish(mpv,t,bridge.cues,bridge.navigation.load()&2,bridge,
                                mono,speech,event->event_id==MPV_EVENT_SEEK);
                            if (!current.paused && current.prompt.target>t) {
                                bool opening=std::string_view(current.prompt.kind)=="intro";
                                auto& skipped=opening?skippedOpening:skippedEnding;
                                int mode=opening?bridge.cues.openingMode:bridge.cues.endingMode;
                                double target=current.prompt.target;
                                if (mode==1 && !skipped && mpv_set_property(mpv,"time-pos",MPV_FORMAT_DOUBLE,&target)>=0)
                                    skipped=true;
                            }
                            if (bridge.enabled) bridge.publish(mpv,position,current.prompt,mailbox.needsArabic(),mailbox.externalArabic(),mailbox.arabicCue(mpv),mailbox.provider(),mailbox.syncState(),current.timing,mono,speech.snapshot(mono.epoch()));
                            if (current.paused || current.buffering) PostMessageW(hwnd,repaint,0,0);
                        }
                    }
                    if (test) {
                        probe.sample(mpv);
                        if (!fps) mpv_get_property(mpv, "container-fps", MPV_FORMAT_DOUBLE, &fps);
                    }
                }
            }
        } catch (...) { failure = std::current_exception(); }
        if (!stop.stop_requested()) PostMessageW(hwnd, clientDone, 0, 0);
    }
};

int play(HWND hwnd, Window& window, const std::filesystem::path& path, bool test,
         bool software, double& resume) {
    Player player(mpv_create(), mpv_terminate_destroy);
    auto* mpv = player.get();
    if (!mpv) throw std::runtime_error("Cannot create libmpv");
    auto option = [mpv](const char* key, const char* value) {
        check(mpv_set_option_string(mpv, key, value), key);
    };
    option("config", "no");
    option("load-scripts", "no");
    option("ytdl", "no");
    option("input-default-bindings", "no");
    option("vo", "libmpv");
    bool captionsOff=false;
    if (!window.overlay.prefs.ini.empty()) {
        const auto file=window.overlay.prefs.ini.parent_path()/L"video.ini";
        auto read=[&](const wchar_t* name,int maximum,int fallback=0) {
            UINT n=GetPrivateProfileIntW(L"Video",name,fallback,file.c_str());
            return n<=UINT(maximum)?int(n):fallback;
        };
        constexpr int seconds[]={5,10,15,30};
        window.overlay.seekStep=seconds[read(L"Seek",3,1)];
        window.bridge.cues.countdownSeconds=seconds[read(L"Countdown",3)];
        window.bridge.cues.openingMode=read(L"Opening",2);
        window.bridge.cues.endingMode=read(L"Ending",2);
        if (read(L"Fill",1)) option("panscan","1");
        const char* languages[]={"","jpn,ja","eng,en","ara,ar"};
        if (int audio=read(L"Audio",3)) option("alang",languages[audio]);
        captionsOff=read(L"CaptionsOff",1)!=0;
        if (captionsOff) option("sid","no");
        if (!GetEnvironmentVariableW(L"DEKOY_ANIME4K",nullptr,0))
            window.overlay.enhancement.requested=static_cast<anime4k::Preset>(read(L"Preset",anime4k::Count-1));
    }
    window.overlay.initializePresets(mpv);
    auto& enhancement=window.overlay.enhancement;
    enhancement.diagnostics=test;
    const bool shaders = enhancement.effective != anime4k::Off;
    if (test) std::printf("anime4k_configured=%d\n", shaders);
    option("sub-auto",window.bridge.stream.empty()?"exact":"no");
    window.overlay.prefs.configure(option);
    window.overlay.mailbox.initialSyncMode(window.overlay.prefs.value[ui::SubtitlePrefs::AutoSync]);
    window.overlay.mailbox.prefer(captionsOff?-1:window.overlay.prefs.value[ui::SubtitlePrefs::LanguageRow]);
    if (!window.bridge.stream.empty()) {
        option("tls-verify", "yes");
        option("network-timeout", "10");
    }
    option("hwdec", software ? "no" : "d3d11va,auto-safe");
    const auto resumeAtStart = resume;
    if (resume > 0) option("start", std::to_string(resume).c_str());
    if (window.bridge.enabled) {
        option("pause", window.bridge.paused ? "yes" : "no");
    }
    option("volume",std::to_string(window.bridge.volumePreference.level/10.).c_str());
    if (test || window.bridge.muted) option("mute", "yes");
    check(mpv_initialize(mpv), "initialize");

    video::Metrics metrics;
    Client client;
    video::Renderer renderer(hwnd, mpv, test ? &metrics : nullptr);
    renderer.enhancement=&enhancement;
    if (window.bridge.enabled) renderer.firstPresent=&window.bridge.firstPresent;
    auto& color=window.overlay.color;
    color.target=hdr::Standard;
    color.failed=false;
    color.peak=0;
    renderer.color=&color;
    if (test && !window.exercise && !window.testPresets) {
        wchar_t mode[16]{};
        GetEnvironmentVariableW(L"DEKOY_TEST_HDR",mode,16);
        renderer.testSDR=!wcscmp(mode,L"fallback") || !wcscmp(mode,L"cinema-sdr");
        renderer.testFloat=!wcscmp(mode,L"original") || !wcscmp(mode,L"native") || !wcscmp(mode,L"expand");
        if (!wcscmp(mode,L"expand")) color.mode=hdr::Expand;
        if (!wcscmp(mode,L"cinema") || !wcscmp(mode,L"cinema-sdr")) {
            color.mode=hdr::Cinematic;
            renderer.testFloat=!renderer.testSDR;
        }
        if (!wcscmp(mode,L"original")) color.mode=hdr::Original;
    }
    if (!test) {
        renderer.overlay=&window.overlay;
        window.overlay.canceled=&window.bridge.cues.canceled;
        window.overlay.navigation=&window.bridge.navigation;
    }
    std::jthread events([&](std::stop_token stop) { client.run(stop, color, window.overlay.enhancement, window.bridge, window.overlay.mailbox, hwnd, mpv, path, test); });
    window.renderer = &renderer;
    renderer.checkPixels = test;
    renderer.testPresets = window.testPresets;
    if (window.exercise) {
        window.nextStep = video::Clock::now() + std::chrono::milliseconds(850);
    }
    MSG msg{};
    window.done = false;
    int status = 0;
    // Present can block until the next frame. Prioritize input over queued frame callbacks.
    while (!window.done) {
        if (!PeekMessageW(&msg,nullptr,0,0,PM_REMOVE | PM_QS_INPUT) &&
            (status=GetMessageW(&msg,nullptr,0,0))<=0) break;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    window.renderer = nullptr;
    events.request_stop();
    mpv_wakeup(mpv);
    events.join();
    // Save even when Next or Close was pressed during the drag debounce.
    window.bridge.volumePreference.flush(true);
    resume = client.position;
    if (status < 0) throw std::runtime_error("Message loop failed");
    if (window.failure) std::rethrow_exception(window.failure);
    if (client.failure) std::rethrow_exception(client.failure);
    if (window.bridge.enabled) {
        if (window.overlay.destination)
            window.bridge.emit("{\"v\":1,\"state\":\"%s\"}\n",window.overlay.destination);
        else if (client.eof && window.bridge.cues.canceled)
            window.bridge.emit("{\"v\":1,\"state\":\"completed\"}\n");
        else window.bridge.emit("{\"v\":1,\"state\":\"%s\"}\n",client.eof ? "ended" : "stopped");
    }
    if (!test) return 0;
    std::printf("source_trc=%d output_mode=%d display_peak=%d hdr_failed=%d\n",int(color.source.load()),int(color.presented),color.display,int(color.failed.load()));
    std::printf("frame_hash=%llu changing_pixels=%d\n", metrics.firstHash,int(metrics.changingPixels));
    if (window.testPresets && (window.switches != anime4k::Count || metrics.presents < 24*(anime4k::Count+1)+1)) return 1;
    if (enhancement.active==anime4k::Automatic)
        std::printf("auto_samples=%u switches=%u effective=%d peak_gpu_ms=%.3f\n",
            enhancement.samples,enhancement.switches,int(enhancement.effective.load()),enhancement.peakMs);
    const bool playbackOK = client.probe.report(client.eof);
    if (window.exercise) {
        std::printf("reset_resume=%.2f transitions=%u steps=%u changing_pixels=%d\n",
                    resumeAtStart, window.transitions, window.step, metrics.changingPixels);
        if (window.step != 5 || window.transitions != 2 || metrics.resizes < 3 ||
            !metrics.changingPixels || resumeAtStart <= 0) return 1;
    }
    std::printf("gpu_queries=%u\n",renderer.queryCount);
    return metrics.report(client.fps) && playbackOK ? 0 : 1;
}
} // namespace

#ifndef DEKOY_EMBEDDED
int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    int argc = 0;
    auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv) return 1;
    const bool exercise = argc >= 2 && !wcscmp(argv[1], L"--test-window");
    const bool presets = argc >= 2 && !wcscmp(argv[1], L"--test-presets");
    const bool test = presets || exercise || (argc >= 2 && !wcscmp(argv[1], L"--test"));
    const bool picker = argc == 2 && !wcscmp(argv[1], L"--bridge");
    const bool sourceTest = argc == 2 && !wcscmp(argv[1], L"--bridge-source-test");
    const bool source = sourceTest || (argc == 2 && !wcscmp(argv[1], L"--bridge-source"));
    const bool unattended = sourceTest || (argc == 3 && !wcscmp(argv[1], L"--bridge-test"));
    const int index = (test || unattended) ? 2 : 1;
    const bool software = argc > index && !wcscmp(argv[index], L"--software");
    const int fileIndex = index + software;
    std::filesystem::path path = argc == fileIndex+1 ? argv[fileIndex] : L"";
    LocalFree(argv);
    Window window;
    window.testPresets = presets;
#else
int playEmbedded(HWND host,HANDLE input,HANDLE output,bool source,bool fullscreen) {
    auto instance=GetModuleHandleW(nullptr);
    const bool exercise=false,test=false,software=false,unattended=false,picker=!source;
    std::filesystem::path path;
    Window window;
    window.host=host;
    window.fullscreen=window.overlay.fullscreen=fullscreen;
    window.bridge.fullscreen=fullscreen;
    window.bridge.input=input;
    window.bridge.output=output;
#endif
    HWND hwnd = nullptr;
    window.exercise = exercise;
    window.bridge.enabled = picker || unattended || source;
    window.bridge.muted = unattended;
    int result = 1;
    try {
        if (!test && (!unattended || GetEnvironmentVariableW(L"DEKOY_TEST_VOLUME",nullptr,0)))
            window.bridge.volumePreference.load();
        if (source) {
            auto input = window.bridge.readSource();
            if (input.starts_with("https://") || input.starts_with("http://127.0.0.1:") ||
                input.starts_with("http://localhost:") || input.starts_with("http://[::1]:") ||
                input.starts_with("http://127.0.0.1/") || input.starts_with("http://localhost/") ||
                input.starts_with("http://[::1]/")) {
                window.bridge.stream = std::move(input);
                path = L"Authorized stream";
            } else {
                path = std::u8string(reinterpret_cast<const char8_t*>(input.data()), input.size());
                if (!path.is_absolute()) throw std::runtime_error("Invalid local source");
            }
        }
        if (picker) {
            path = window.bridge.choose(window.host);
            if (path.empty()) {
                window.bridge.emit("{\"v\":1,\"state\":\"stopped\"}\n");
                return 0;
            }
        }
        if (path.empty() || (path.has_root_name() && path.root_name().native().starts_with(L"\\\\")))
            throw std::runtime_error("Usage: DekoyPlayer.exe [--software] <local MP4 or MKV file>");
        if (window.bridge.stream.empty()) {
            path = std::filesystem::absolute(path);
            const auto ext = path.extension().wstring();
            if ((_wcsicmp(ext.c_str(), L".mp4") && _wcsicmp(ext.c_str(), L".mkv")) ||
                !std::filesystem::is_regular_file(path))
                throw std::runtime_error("Select an existing local .mp4 or .mkv file.");
        }
        if (window.bridge.enabled) {
            window.bridge.emit("{\"v\":1,\"state\":\"loading\"}\n");
        }
#ifdef DEKOY_EMBEDDED
        if (!desktopLoadPlayer(host)) {
            MessageBoxW(host,L"Repair the DEKOY installation to restore libmpv-2.dll.",L"DEKOY",MB_ICONERROR);
            return 1;
        }
#endif
        if (!window.host) SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        WNDCLASSW wc{};
        wc.style = CS_DBLCLKS;
        wc.hInstance = instance;
        wc.lpfnWndProc = windowProc;
        wc.lpszClassName = windowClass;
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hbrBackground = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
        if (!RegisterClassW(&wc) && GetLastError()!=ERROR_CLASS_ALREADY_EXISTS) throw std::runtime_error("Window registration failed");
        if (window.host) {
            RECT r{};
            GetClientRect(window.host,&r);
            hwnd=CreateWindowW(windowClass,L"DEKOY playback",WS_CHILD|WS_CLIPCHILDREN|WS_CLIPSIBLINGS,
                               0,0,r.right,r.bottom,window.host,nullptr,instance,&window);
        } else hwnd = CreateWindowW(windowClass, (L"Dekoy Player - " + path.filename().wstring()).c_str(),
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 960, 540,
            nullptr, nullptr, instance, &window);
        if (!hwnd) throw std::runtime_error("Window creation failed");
        if (!test && !unattended) {
            window.overlay.prefs.load(ui::SubtitlePrefs::location());
            window.overlay.loadVideoOutput();
            DragAcceptFiles(hwnd,TRUE);
        }
        window.overlay.window=hwnd;
        window.overlay.title=path.stem().wstring();
#ifdef DEKOY_EMBEDDED
        desktopSurface(host,hwnd);
#endif
        if (!test && !unattended) ShowWindow(hwnd, SW_SHOW);
        double resume = 0;
        try {
            result = play(hwnd, window, path, test, software, resume);
        } catch (const video::DeviceLost&) {
            window.failure = nullptr;
            MSG stale{};
            while (PeekMessageW(&stale, hwnd, clientDone, clientDone, PM_REMOVE)) {}
            result = play(hwnd, window, path, test, software, resume);
        }
    } catch (const std::exception& error) {
        if (test || window.bridge.enabled) std::fprintf(stderr, "%s\n", error.what());
        else MessageBoxA(hwnd, error.what(), "Dekoy Player", MB_OK | MB_ICONERROR);
    }
    if (hwnd) DestroyWindow(hwnd);
    return result;
}
