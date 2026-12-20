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
#include <memory>
#include <stdexcept>
#include <string>

namespace {
constexpr UINT mpvReady = WM_APP + 1;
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

LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    // Keep the parent HWND alive until libmpv has released its child window.
    if (msg == WM_CLOSE || (msg == WM_KEYDOWN && w == VK_ESCAPE)) {
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, w, l);
}

int play(HWND hwnd, const std::filesystem::path& path, bool test, bool software) {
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
    option("vo", "gpu");
    option("hwdec", software ? "no" : "auto-safe");
    if (test) option("mute", "yes");
    int64_t parent = HandleToULong(hwnd);
    check(mpv_set_option(mpv, "wid", MPV_FORMAT_INT64, &parent), "wid");
    check(mpv_initialize(mpv), "initialize");
    // This callback can run on an arbitrary mpv thread. Only signal the UI thread.
    mpv_set_wakeup_callback(mpv, [](void* data) {
        PostMessageW(static_cast<HWND>(data), mpvReady, 0, 0);
    }, hwnd);
    const auto file = path.u8string();
    const char* args[] = {"loadfile", reinterpret_cast<const char*>(file.c_str()), "replace", nullptr};
    check(mpv_command_async(mpv, 1, args), "loadfile");
    PostMessageW(hwnd, mpvReady, 0, 0);
    Probe probe;
    if (test && !SetTimer(hwnd, 1, 100, nullptr)) throw std::runtime_error("Probe timer failed");
    MSG msg{};
    for (;;) {
        const int status = GetMessageW(&msg, nullptr, 0, 0);
        if (status == -1) throw std::runtime_error("Message loop failed");
        if (!status) return test ? 1 : 0;
        if (msg.message == WM_TIMER && test) {
            probe.sample(mpv);
        } else if (msg.message == mpvReady) {
            for (;;) {
                auto* event = mpv_wait_event(mpv, 0);
                if (event->event_id == MPV_EVENT_NONE) break;
                if (event->event_id == MPV_EVENT_COMMAND_REPLY) check(event->error, "loadfile");
                if (event->event_id == MPV_EVENT_SHUTDOWN) return test ? 1 : 0;
                if (event->event_id == MPV_EVENT_END_FILE) {
                    auto* end = static_cast<mpv_event_end_file*>(event->data);
                    if (end->reason == MPV_END_FILE_REASON_REDIRECT) continue;
                    if (end->reason == MPV_END_FILE_REASON_ERROR) check(end->error, "playback");
                    return test && !probe.report(end->reason == MPV_END_FILE_REASON_EOF) ? 1 : 0;
                }
            }
        } else {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}
} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    int argc = 0;
    auto argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv) return 1;
    const bool test = argc >= 2 && !wcscmp(argv[1], L"--test");
    const int index = test ? 2 : 1;
    const bool software = argc > index && !wcscmp(argv[index], L"--software");
    const int fileIndex = index + software;
    std::filesystem::path path = argc == fileIndex+1 ? argv[fileIndex] : L"";
    LocalFree(argv);
    HWND hwnd = nullptr;
    int result = 1;
    try {
        if (path.empty() || (path.has_root_name() && path.root_name().native().starts_with(L"\\\\")))
            throw std::runtime_error("Usage: DekoyPlayer.exe [--software] <local MP4 or MKV file>");
        path = std::filesystem::absolute(path);
        const auto ext = path.extension().wstring();
        if ((_wcsicmp(ext.c_str(), L".mp4") && _wcsicmp(ext.c_str(), L".mkv")) ||
            !std::filesystem::is_regular_file(path))
            throw std::runtime_error("Select an existing local .mp4 or .mkv file.");
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        WNDCLASSW wc{};
        wc.hInstance = instance;
        wc.lpfnWndProc = windowProc;
        wc.lpszClassName = windowClass;
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hbrBackground = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
        if (!RegisterClassW(&wc)) throw std::runtime_error("Window registration failed");
        hwnd = CreateWindowW(windowClass, (L"Dekoy Player - " + path.filename().wstring()).c_str(),
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 960, 540,
            nullptr, nullptr, instance, nullptr);
        if (!hwnd) throw std::runtime_error("Window creation failed");
        if (!test) ShowWindow(hwnd, SW_SHOW);
        result = play(hwnd, path, test, software);
    } catch (const std::exception& error) {
        if (test) std::fprintf(stderr, "%s\n", error.what());
        else MessageBoxA(hwnd, error.what(), "Dekoy Player", MB_OK | MB_ICONERROR);
    }
    if (hwnd) DestroyWindow(hwnd);
    return result;
}
