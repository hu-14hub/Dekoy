#pragma once
#include <commdlg.h>
#include <atomic>
#include <charconv>
#include <string_view>

// The only input is the inherited pipe. No listener, shell, or mpv command passthrough.
struct Bridge {
    bool enabled = false;
    bool paused = false, muted = false;
    double volume = 100;
    std::atomic<bool> fullscreen{false};
    std::string pending;

    static bool available(DWORD& bytes) {
        return PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE), nullptr, 0, nullptr, &bytes, nullptr);
    }

    // Cancel the modal picker too if the parent closes its end of the pipe.
    static UINT_PTR CALLBACK pickerHook(HWND dlg, UINT msg, WPARAM w, LPARAM) {
        if (msg == WM_INITDIALOG) SetTimer(dlg, 1, 250, nullptr);
        if (msg == WM_TIMER && w == 1) {
            DWORD bytes{};
            if (!available(bytes) || bytes) PostMessageW(GetParent(dlg), WM_CLOSE, 0, 0);
        }
        return 0;
    }

    static std::filesystem::path choose() {
        wchar_t name[32768]{};
        OPENFILENAMEW picker{};
        picker.lStructSize = sizeof(picker);
        picker.lpstrTitle = L"Dekoy Player - Open local video";
        picker.lpstrFilter = L"Video files (*.mp4;*.mkv)\0*.mp4;*.mkv\0";
        picker.lpstrFile = name;
        picker.nMaxFile = std::size(name);
        picker.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR |
                       OFN_EXPLORER | OFN_ENABLEHOOK | OFN_DONTADDTORECENT;
        picker.lpfnHook = pickerHook;
        if (GetOpenFileNameW(&picker)) return name;
        if (CommDlgExtendedError()) throw std::runtime_error("Cannot open the Windows file picker");
        return {};
    }

    static void flag(mpv_handle* mpv, const char* key, bool value) {
        int v = value;
        check(mpv_set_property(mpv, key, MPV_FORMAT_FLAG, &v), key);
    }

    void control(mpv_handle* mpv, HWND hwnd, std::string_view line) {
        auto split = line.find(' ');
        if (split == line.npos) throw std::runtime_error("Invalid control");
        auto key = line.substr(0, split);
        auto arg = line.substr(split + 1);
        double value{};
        auto parsed = std::from_chars(arg.data(), arg.data()+arg.size(), value);
        if (parsed.ec != std::errc{} || parsed.ptr != arg.data()+arg.size() ||
            !std::isfinite(value) || value < 0) throw std::runtime_error("Invalid control value");
        if (key == "seek" && value <= 604800) {
            check(mpv_set_property(mpv, "time-pos", MPV_FORMAT_DOUBLE, &value), "seek");
        } else if (key == "volume" && value <= 100) {
            check(mpv_set_property(mpv, "volume", MPV_FORMAT_DOUBLE, &value), "volume");
        } else if (key == "pause" && value <= 1) flag(mpv, "pause", value != 0);
        else if (key == "mute" && value <= 1) flag(mpv, "mute", value != 0);
        else if (key == "fullscreen" && value <= 1)
            PostMessageW(hwnd, WM_APP + 4, value != 0, 0);
        else throw std::runtime_error("Unsupported control");
    }

    bool poll(mpv_handle* mpv, HWND hwnd) {
        DWORD count{};
        if (!available(count)) return false;
        if (!count) return true;
        char buffer[1024];
        if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), buffer,
                      std::min<DWORD>(count, sizeof(buffer)), &count, nullptr) || !count) return false;
        pending.append(buffer, count);
        for (;;) {
            auto end = pending.find('\n');
            if (end == pending.npos) break;
            auto line = pending.substr(0, end);
            pending.erase(0, end + 1);
            if (line == "stop") return false;
            control(mpv, hwnd, line);
        }
        if (pending.size() > 128) throw std::runtime_error("Oversized control");
        return true;
    }

    void publish(mpv_handle* mpv, double position) {
        double duration{};
        int pause{}, mute{};
        if (mpv_get_property(mpv, "duration", MPV_FORMAT_DOUBLE, &duration) < 0 ||
            !std::isfinite(duration) || !std::isfinite(position) || duration <= 0) return;
        if (mpv_get_property(mpv, "pause", MPV_FORMAT_FLAG, &pause) < 0 ||
            mpv_get_property(mpv, "mute", MPV_FORMAT_FLAG, &mute) < 0 ||
            mpv_get_property(mpv, "volume", MPV_FORMAT_DOUBLE, &volume) < 0) return;
        paused = pause;
        muted = mute;
        std::printf("{\"v\":1,\"state\":\"%s\",\"position\":%.3f,\"duration\":%.3f,"
                    "\"volume\":%.1f,\"muted\":%s,\"fullscreen\":%s}\n",
                    paused ? "paused" : "playing", position, duration, volume,
                    muted ? "true" : "false", fullscreen.load() ? "true" : "false");
        std::fflush(stdout);
    }
};
