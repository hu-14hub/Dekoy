#pragma once
#include <commdlg.h>
#include <atomic>
#include <cstdarg>
#include "cues.h"
#include "subtitle-sync.h"
#include "speech.h"
#include <charconv>
#include <string_view>

// Device-local output level, shared by the desktop and standalone players.
// Store tenths of a percent to match the precision of bridge snapshots.
struct PlayerVolume {
    std::filesystem::path file;
    int saved = 1000, level = 1000;
    ULONGLONG due = 0;

    void load() {
        std::wstring root(32768, 0);
        auto n = GetEnvironmentVariableW(L"LOCALAPPDATA",root.data(),static_cast<DWORD>(root.size()));
        if (!n || n>=root.size()) return;
        root.resize(n);
        file = std::filesystem::path(root) / L"Dekoy" / L"player-volume.ini";
        auto value = GetPrivateProfileIntW(L"Player",L"VolumeTenths",1000,file.c_str());
        if (value<=1000) saved=level=static_cast<int>(value);
    }
    void changed(double value) {
        level=static_cast<int>(std::lround(std::clamp(value,0.,100.)*10));
        due=GetTickCount64()+200;
    }
    void flush(bool closing=false) {
        if (level==saved || file.empty() || (!closing && GetTickCount64()<due)) return;
        std::error_code ec;
        std::filesystem::create_directories(file.parent_path(),ec);
        if (!ec && WritePrivateProfileStringW(L"Player",L"VolumeTenths",std::to_wstring(level).c_str(),file.c_str()))
            saved=level;
        else due=GetTickCount64()+5000;
    }
};

// The only input is the inherited pipe. No listener, shell, or mpv command passthrough.
struct Bridge {
    struct Transfer {
        int peers=-1, kib=0, percent=0, providers=0, seeds=-1, attempt=1;
        std::string group;
    } transfer;
    std::string subtitleToken;
    std::vector<std::pair<std::string,std::string>> alternatives;
    bool searchReady=false, searchDone=false;
    bool animeTosho=false,subdl=false,subsource=false,wyzie=false;
    EpisodeCues cues;
    bool enabled = false;
    std::atomic<ULONGLONG> firstPresent{0};
    std::atomic<int> navigation{0};
    UINT accent=0xffffff;
    bool paused = false, muted = false;
    double volume = 100;
    PlayerVolume volumePreference;
    std::atomic<bool> fullscreen{false};
    std::string pending, stream, series, episode;

    // A source session begins with a length-prefixed UTF-8 record on the
    // inherited input pipe. Read exactly that record, leaving controls queued.
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    HANDLE output = nullptr;
    void emit(const char* format, ...) {
        char line[2048];
        va_list args;
        va_start(args,format);
        int length=std::vsnprintf(line,sizeof(line),format,args);
        va_end(args);
        if (length<0 || length>=int(sizeof(line))) return;
        if (output) {
            DWORD written{};
            WriteFile(output,line,length,&written,nullptr);
        } else {
            std::fputs(line,stdout);
            std::fflush(stdout);
        }
    }

    std::string readSource() {
        auto readAll = [this](void* dst, DWORD size) {
            auto* p = static_cast<char*>(dst);
            while (size) {
                DWORD n{};
                if (!ReadFile(input, p, size, &n, nullptr) || !n)
                    throw std::runtime_error("Source connection closed");
                p += n;
                size -= n;
            }
        };
        DWORD size{};
        readAll(&size, sizeof(size));
        if (!size || size > 65536) throw std::runtime_error("Invalid source length");
        std::string text(size, '\0');
        readAll(text.data(), size);
        if (text.find_first_of("\r\n\0", 0, 3) != std::string::npos)
            throw std::runtime_error("Invalid media source");
        return text;
    }

    bool available(DWORD& bytes) {
        return PeekNamedPipe(input, nullptr, 0, nullptr, &bytes, nullptr);
    }

    // Cancel the modal picker too if the parent closes its end of the pipe.
    static UINT_PTR CALLBACK pickerHook(HWND dlg, UINT msg, WPARAM w, LPARAM l) {
        if (msg == WM_INITDIALOG) {
            SetWindowLongPtrW(dlg,GWLP_USERDATA,reinterpret_cast<OPENFILENAMEW*>(l)->lCustData);
            SetTimer(dlg, 1, 250, nullptr);
        }
        if (msg == WM_TIMER && w == 1) {
            DWORD bytes{};
            auto self=reinterpret_cast<Bridge*>(GetWindowLongPtrW(dlg,GWLP_USERDATA));
            if (!self || !self->available(bytes) || bytes) PostMessageW(GetParent(dlg), WM_CLOSE, 0, 0);
        }
        return 0;
    }

    std::filesystem::path choose(HWND owner) {
        wchar_t name[32768]{};
        OPENFILENAMEW picker{};
        picker.lStructSize = sizeof(picker);
        picker.lpstrTitle = L"Dekoy Player - Open local video";
        picker.lpstrFilter = L"Video files (*.mp4;*.mkv)\0*.mp4;*.mkv\0";
        picker.lpstrFile = name;
        picker.nMaxFile = std::size(name);
        picker.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR |
                       OFN_EXPLORER | OFN_ENABLEHOOK | OFN_DONTADDTORECENT;
        picker.hwndOwner = owner;
        picker.lCustData = reinterpret_cast<LPARAM>(this);
        picker.lpfnHook = pickerHook;
        if (GetOpenFileNameW(&picker)) return name;
        if (CommDlgExtendedError()) throw std::runtime_error("Cannot open the Windows file picker");
        return {};
    }

    static void flag(mpv_handle* mpv, const char* key, bool value) {
        int v = value;
        check(mpv_set_property(mpv, key, MPV_FORMAT_FLAG, &v), key);
    }

    // IDs are container-local. Only restore an unambiguous language on a new cut.
    static std::string trackLanguage(mpv_handle* mpv,const std::string& key) {
        char* raw=mpv_get_property_string(mpv,key.c_str());
        if(!raw) return "";
        std::string lang(raw);
        mpv_free(raw);
        if(lang.size()<2 || lang.size()>3 || lang=="und" ||
           lang.find_first_not_of("abcdefghijklmnopqrstuvwxyz")!=lang.npos) return "";
        return lang;
    }
    static void restoreLanguage(mpv_handle* mpv,bool audio,std::string_view lang) {
        const char* property=audio?"aid":"sid";
        if(!audio && lang=="off"){mpv_set_property_string(mpv,property,"no");return;}
        int64_t count=0,match=0;
        if(lang.empty() || mpv_get_property(mpv,"track-list/count",MPV_FORMAT_INT64,&count)<0 || count>256) return;
        for(int64_t n=0;n<count;n++){
            const auto key="track-list/"+std::to_string(n)+"/";
            char* type=mpv_get_property_string(mpv,(key+"type").c_str());
            if(!type) continue;
            bool same=std::string_view(type)==(audio?"audio":"sub");
            mpv_free(type);
            if(!same || trackLanguage(mpv,key+"lang")!=lang) continue;
            if(match || mpv_get_property(mpv,(key+"id").c_str(),MPV_FORMAT_INT64,&match)<0) return;
        }
        if(match>0) mpv_set_property(mpv,property,MPV_FORMAT_INT64,&match);
    }
    void control(mpv_handle* mpv, HWND hwnd, std::string_view line) {
        auto split = line.find(' ');
        if (split == line.npos) throw std::runtime_error("Invalid control");
        auto key = line.substr(0, split);
        auto arg = line.substr(split + 1);
        if(key=="resume-audio" || key=="resume-sub"){
            restoreLanguage(mpv,key=="resume-audio",arg);
            return;
        }
        if (key=="heading") {
            auto tab=arg.find('\t');
            if (tab==arg.npos || !tab || tab>200 || arg.size()-tab-1>200)
                throw std::runtime_error("Invalid heading");
            series=arg.substr(0,tab);
            episode=arg.substr(tab+1);
            return;
        }
        if (key=="arabic-search" && (arg=="ready" || arg=="done")) {
            searchReady=true;
            searchDone=arg=="done";
            return;
        }
        if (key=="alternate-subdl" || key=="alternate-subsource" || key=="alternate-wyzie" ||
            key=="alternate-animetosho" || key=="alternate-opensubtitles") {
            if (arg.size()!=32 || arg.find_first_not_of("0123456789abcdef")!=arg.npos || alternatives.size()>=4)
                throw std::runtime_error("Invalid subtitle alternative");
            alternatives.emplace_back(key.substr(10),arg);
            return;
        }
        if (key=="arabic" || key=="arabic-tosho" || key=="arabic-subdl" || key=="arabic-subsource" || key=="arabic-wyzie") {
            if (arg.size()!=32 || arg.find_first_not_of("0123456789abcdef")!=arg.npos)
                throw std::runtime_error("Invalid subtitle token");
            subtitleToken=arg;
            animeTosho=key=="arabic-tosho";
            subdl=key=="arabic-subdl";
            subsource=key=="arabic-subsource";
            wyzie=key=="arabic-wyzie";
            return;
        }
        if (key=="transfer" || key=="transfer2") {
            Transfer sample;
            auto number=[&](int& value,int max){
                auto end=arg.data()+arg.size();
                auto field=std::from_chars(arg.data(),end,value);
                if (field.ec!=std::errc{} || field.ptr==end || *field.ptr!=' ' || value<0 || value>max)
                    throw std::runtime_error("Invalid transfer data");
                arg.remove_prefix(field.ptr-arg.data()+1);
            };
            number(sample.peers,100000);
            number(sample.kib,100000000);
            number(sample.percent,100);
            if (key=="transfer2") {
                number(sample.providers,31);
                number(sample.seeds,10000001);
                --sample.seeds; // Wire value zero means unknown, one means zero seeds.
                number(sample.attempt,3);
            }
            if (arg.size()>72) throw std::runtime_error("Invalid group");
            sample.group=arg;
            transfer=sample;
            return;
        }
        if (key=="intro" || key=="outro") {
            EpisodeCues::Range range;
            auto begin=arg.data(), end=begin+arg.size();
            auto a=std::from_chars(begin,end,range.start);
            if (a.ec!=std::errc{} || a.ptr==end || *a.ptr!=' ') throw std::runtime_error("Invalid cue");
            auto b=std::from_chars(a.ptr+1,end,range.end);
            if (b.ec!=std::errc{} || b.ptr!=end || !range.valid(604800)) throw std::runtime_error("Invalid cue");
            (key=="intro"?cues.onlineIntro:cues.onlineOutro)=range;
            return;
        }
        double value{};
        auto parsed = std::from_chars(arg.data(), arg.data()+arg.size(), value);
        if (parsed.ec != std::errc{} || parsed.ptr != arg.data()+arg.size() ||
            !std::isfinite(value) || value < 0) throw std::runtime_error("Invalid control value");
        if (key == "seek" && value <= 604800) {
            check(mpv_set_property(mpv, "time-pos", MPV_FORMAT_DOUBLE, &value), "seek");
        } else if (key == "volume" && value <= 100) {
            check(mpv_set_property(mpv, "volume", MPV_FORMAT_DOUBLE, &value), "volume");
            volumePreference.changed(value);
        } else if (key=="resume-speed" && value>=0.1 && value<=4) {
            mpv_set_property(mpv,"speed",MPV_FORMAT_DOUBLE,&value);
        } else if (key=="accent" && value<=0xffffff && value==UINT(value)) {
            accent=UINT(value);
        } else if (key=="countdown" && value<=1) {
            cues.countdownEnabled=value!=0;
        } else if (key=="cancel-next" && value==1) {
            cues.canceled=true;
        } else if (key == "navigation" && value <= 3 && value == int(value)) {
            navigation = int(value);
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
        if (!ReadFile(input, buffer,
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
        if (pending.size() > 512) throw std::runtime_error("Oversized control");
        return true;
    }

    void publish(mpv_handle* mpv, double position,EpisodeCues::Prompt prompt,bool needsArabic,bool attached,bool visible,const std::string& provider,const ui::SubtitleSync& sync,const ui::SyncStatus& timing,const audio::Mono& mono,const audio::Detection& vad) {
        double duration{};
        int pause{}, mute{};
        if (!std::isfinite(position)) return;
        int seekable{};
        mpv_get_property(mpv, "seekable", MPV_FORMAT_FLAG, &seekable);
        if (!seekable || mpv_get_property(mpv, "duration", MPV_FORMAT_DOUBLE, &duration) < 0 ||
            !std::isfinite(duration) || duration < 0) duration = 0;
        if (mpv_get_property(mpv, "pause", MPV_FORMAT_FLAG, &pause) < 0 ||
            mpv_get_property(mpv, "mute", MPV_FORMAT_FLAG, &mute) < 0 ||
            mpv_get_property(mpv, "volume", MPV_FORMAT_DOUBLE, &volume) < 0) return;
        int64_t subtitle=0;
        mpv_get_property(mpv,"sid",MPV_FORMAT_INT64,&subtitle);
        double ahead=0;
        int buffering=0;
        if (mpv_get_property(mpv,"demuxer-cache-duration",MPV_FORMAT_DOUBLE,&ahead)<0 || !std::isfinite(ahead))
            ahead=0;
        mpv_get_property(mpv,"paused-for-cache",MPV_FORMAT_FLAG,&buffering);
        paused = pause;
        muted = mute;
        const auto audioLang=trackLanguage(mpv,"current-tracks/audio/lang");
        const auto subLang=trackLanguage(mpv,"current-tracks/sub/lang");
        double playbackSpeed=1;
        mpv_get_property(mpv,"speed",MPV_FORMAT_DOUBLE,&playbackSpeed);
        const auto presented=firstPresent.load();
        emit("{\"v\":1,\"accentRGB\":%u,\"frameAgeMs\":%lld,\"headingUI\":1,\"transferUI\":1,\"providerUI\":3,\"state\":\"%s\",\"position\":%.3f,\"duration\":%.3f,"
                    "\"audioLang\":\"%s\",\"subLang\":\"%s\",\"playbackSpeed\":%.3f,\"cacheSeconds\":%.2f,\"starved\":%s,\"nextCanceled\":%s,"
                    "\"skip\":\"%s\",\"skipEnd\":%.3f,\"countdown\":%d,"
                    "\"subtitleAlternates\":true,\"subtitleSearchDone\":%s,\"subtitleProviders\":true,\"needsArabic\":%s,\"externalArabic\":%s,\"arabicCue\":%s,\"animeToshoSubtitle\":%s,\"subdlSupported\":true,\"subdlSubtitle\":%s,\"subsourceSupported\":true,\"subsourceSubtitle\":%s,\"wyzieSupported\":true,\"wyzieSubtitle\":%s,"
                    "\"mono\":{\"ready\":%s,\"frames\":%u,\"signal\":%u,\"epoch\":%u},"
                    "\"vad\":{\"ready\":%s,\"windows\":%u,\"speaking\":%s,\"onset\":%.3f,\"segments\":%u,\"start\":%.3f,\"end\":%.3f,\"peak\":%.3f},"
                    "\"autoSync\":{\"mode\":%d,\"status\":\"%s\",\"source\":\"%s\",\"confidence\":\"%s\",\"matches\":%d,\"indexedCues\":%zu,\"segments\":%zu},"
                    "\"syncCues\":[%zu,%zu],\"audioMatched\":%s,\"speechCues\":%zu,\"driftRate\":%.6f,\"autoSyncSeconds\":%.2f,\"subtitleId\":%lld,\"volume\":%.1f,\"muted\":%s,\"fullscreen\":%s}\n",
                    accent,presented ? static_cast<long long>(GetTickCount64()-presented) : -1LL,
                    paused ? "paused" : "playing", position, duration,audioLang.c_str(),subLang.c_str(),playbackSpeed,ahead,buffering?"true":"false",
                    cues.canceled?"true":"false",prompt.kind,prompt.target,prompt.countdown,
                    searchDone?"true":"false",needsArabic?"true":"false",attached?"true":"false",visible?"true":"false",provider=="animetosho"?"true":"false",provider=="subdl"?"true":"false",provider=="subsource"?"true":"false",provider=="wyzie"?"true":"false",
                    mono.available()?"true":"false",mono.total(),mono.signalFrames(),mono.epoch(),
                    vad.ready?"true":"false",vad.windows,vad.speaking?"true":"false",vad.onset,vad.segments,vad.start,vad.end,vad.peak,
                    timing.mode,timing.state,timing.source,timing.confidence,sync.matched,sync.index.size(),sync.segments.size(),
                    sync.arabic.size(),sync.reference.size(),sync.audioMatched?"true":"false",sync.speech.size(),sync.rate,sync.correction,static_cast<long long>(subtitle),volume,
                    muted ? "true" : "false", fullscreen.load() ? "true" : "false");
    }
};
