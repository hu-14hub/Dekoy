#pragma once
#include <mutex>
#include <future>
#include <map>
#include <set>
#include "subtitles.h"
#include "subtitle-sync.h"
#include <deque>
#include <string_view>

namespace ui {
struct Choice {
    std::wstring label;
    std::string value;
    bool selected = false;
};
struct PlaybackStats {
    int width=0,height=0;
    double fps=0, syncMs=NAN;
    int64_t drops=-1;
    std::string decoder,codec;
};
struct Snapshot {
    UINT accent=0xffffff;
    PlaybackStats stats;
    SyncStatus timing;

    EpisodeCues::Prompt prompt;
    Bridge::Transfer transfer;
    int height=0;
    double cache=-1;
    std::string text;
#ifdef DEKOY_UI_TEST
    std::string style,font;
    double size=0;
#endif
    double delay = 0, autoDelay = 0;
    double time = 0, duration = 0, volume = 100, speed = 1;
    bool paused = false, muted = false, buffering = true;
    bool canSearch=false;
    std::vector<Choice> audio, subs;
    std::wstring error,series,episode,captionLanguage;
    std::vector<double> chapters;
};

inline std::wstring wide(const std::string& text) {
    if (text == "unavailable" || text.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
    std::wstring out(len, 0);
    if (len) {
        MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, out.data(), len);
        out.pop_back();
    }
    return out;
}

// Only the mpv client thread executes commands and reads properties.
// Neither thread holds the mailbox lock while calling mpv, DXGI or Win32.
class Mailbox {
    struct Action { std::string key, value; };
    std::mutex lock;
    std::deque<Action> pending;
    Snapshot latest, client;
    bool unread=false;
    ULONGLONG nextStats=0;
    bool tracksDirty = true;
    bool dialogue=false, attached=false, known=false;
    int preferred=-1; // -1 locks a manual choice, 0 means Automatic
    std::map<std::wstring,std::string> external;
    std::set<std::string> arabicImports;
    // Bind the generated SRT to the actual MPV track, independent of its provider label.
    std::map<std::wstring,std::string> providerFiles;
    std::string selectedProvider;
    bool requested=false, finished=false;
    bool imported=false,selectedExternalArabic=false;
    SubtitleSync sync,validation;
    std::future<std::vector<SubtitleSync::Cue>> indexing;
    std::string indexingTrack;
    int64_t syncAudio=0;
    bool commentary=false,speechFallback=false,validated=false;
    bool needsSpeech() const {
        return !syncTarget.empty() && !commentary && !manualTiming && !syncFailed && syncMode!=2 &&
            !(syncMode==1 && sync.done) && (syncReference.empty() || speechFallback || !validated);
    }
    std::string syncTarget, syncReference;
    int syncMode=0;
    bool monitoring=false, manualTiming=false, syncFailed=false;
    SyncStatus describeSync(bool audioReady) const {
        SyncStatus info;
        info.mode=syncMode;
        if (manualTiming) info.state="Manual timing";
        else if (syncMode==2) info.state="Off";
        else if (syncFailed) info.state="Sync unavailable";
        else if (syncTarget.empty()) info.state=preferred<0?"Manual track":"Waiting for Arabic";
        else {
            info.source=(syncReference.empty() || speechFallback)?"Speech detection":"Reference track";
            if (sync.done) {
                info.state=sync.rate?"Tracking drift":sync.correction?"Corrected":"Aligned";
                info.confidence=sync.confidence;
                return info;
            }
            if (client.paused) info.state="Paused";
            else if (client.buffering) info.state="Buffering";
            else if ((syncReference.empty() || speechFallback) && commentary) info.state="Sync unavailable";
            else if ((syncReference.empty() || speechFallback) && client.muted) info.state="Audio muted";
            else if ((syncReference.empty() || speechFallback) && !audioReady) info.state="Waiting for audio";
            else if (sync.arabic.size()>=10 && std::max(sync.reference.size(),sync.speech.size())>=10) {
                info.state="Checking timing";
                info.confidence="Low";
                return info;
            } else info.state="Analyzing";
            return info;
        }
        info.confidence="None";
        return info;
    }

    void endMonitor(mpv_handle* mpv) {
        if (!monitoring) return;
        mpv_set_property_string(mpv,"secondary-sid","no");
        monitoring=false;
    }
    void resetMonitor(mpv_handle* mpv) {
        endMonitor(mpv);
        if (sync.correction && !manualTiming) mpv_set_property_string(mpv,"sub-delay","0");
        sync={};
        validation={};
        indexingTrack.clear();
        validated=speechFallback=false;
        syncFailed=false;
        syncTarget.clear();
        syncReference.clear();
    }
    void monitor(mpv_handle* mpv,double time,const audio::Detection& vad,unsigned epoch) {
        if (syncFailed || syncMode==2 || manualTiming || syncTarget.empty() || tracksDirty || property(mpv,"sid")!=syncTarget) return;
        if (sync.done && syncMode==1) return;
        if(indexingTrack==syncTarget && indexing.valid() &&
           indexing.wait_for(std::chrono::seconds(0))==std::future_status::ready){
            try{sync.index=indexing.get();}catch(...){} // Live sampling remains available.
        }
        if (!syncReference.empty() && !monitoring && !speechFallback) {
            auto secondary=property(mpv,"secondary-sid");
            if ((secondary!="no" && secondary!="auto" && secondary!="unavailable") ||
                mpv_set_property_string(mpv,"secondary-sub-visibility","no")<0 ||
                mpv_set_property_string(mpv,"secondary-sid",syncReference.c_str())<0) {
                speechFallback=true;
            } else monitoring=true;
        }
        auto read=[&](const char* key){
            double v{};
            return mpv_get_property(mpv,key,MPV_FORMAT_DOUBLE,&v)>=0?v:-1.;
        };
        SubtitleSync::Cue cue{read("sub-start"),read("sub-end")};
        sync.allowDrift=syncMode==0;
        sync.duration=client.duration;
        const double previous=sync.correction;
        if (monitoring) {
            if (epoch!=sync.epoch) {
                validation={};
                sync.epoch=epoch;
                sync.arabic.clear();
                sync.reference.clear();
                sync.history.clear();
            }
            sync.sample(time,cue,{read("secondary-sub-start"),read("secondary-sub-end")});
            // Validate the initial clock independently. Never average incompatible cuts.
            if(!validated && !commentary && !client.muted && vad.windows){
                validation.allowDrift=false;
                validation.sampleSpeech(time,cue,{vad.start,vad.end},epoch,vad.windows);
                if(validation.done && sync.done){
                    if(std::abs(validation.correction-sync.correction)>.55){
                        // Conflicting sources: drop speculative timing rather than following
                        // either clock blindly. The user can retry or choose a different track.
                        sync={};
                        syncFailed=true;
                    } else validated=true;
                } else if(validation.done && !sync.done && validation.speech.size()>=9){
                    endMonitor(mpv);
                    speechFallback=true;
                    validation.index=std::move(sync.index);
                    sync=std::move(validation);
                    sync.allowDrift=syncMode==0;
                } else if(sync.done && sync.reference.size()>=14) validated=true;
            }
        } else if(!commentary && !client.muted)
            sync.sampleSpeech(time,cue,{vad.start,vad.end},epoch,vad.windows);
        if (sync.correction!=previous &&
            mpv_set_property(mpv,"sub-delay",MPV_FORMAT_DOUBLE,&sync.correction)<0) {
            sync.correction=previous;
            syncFailed=true;
        }
        if (syncFailed || (sync.done && !sync.allowDrift)) endMonitor(mpv);
    }
    void notice(const wchar_t* text) {
        client.error=text;
        errorUntil=GetTickCount64()+2400;
    }
    ULONGLONG errorUntil = 0;

    void tracks(mpv_handle* mpv) {
        int64_t count{};
        if (mpv_get_property(mpv, "track-list/count", MPV_FORMAT_INT64, &count) < 0) return;
        const auto selectedId=property(mpv,"sid");
        int spoken=0;
        commentary=false;
        for(int64_t n=0;n<count;++n){
            auto key="track-list/"+std::to_string(n)+"/";
            if(property(mpv,(key+"type").c_str())!="audio" ||
               property(mpv,(key+"id").c_str())!=std::to_string(syncAudio)) continue;
            spoken=languageIndex(property(mpv,(key+"lang").c_str()));
            auto words=subtitleWords(wide(property(mpv,(key+"title").c_str())));
            commentary=words.find(L" commentary ")!=words.npos;
            break;
        }
        imported=selectedExternalArabic=false;
        selectedProvider.clear();
        std::string match;
        int best=0, referenceScore=0;
        std::string reference;
        known=count>0;
        dialogue=false;
        const int arabic=languageIndex("ar");
        client.audio.clear();
        client.captionLanguage=L"Off";
        client.subs = {{L"Off", "no", true}};
        for (int64_t n = 0; n < count; ++n) {
            auto prefix = "track-list/" + std::to_string(n) + "/";
            auto read = [&](const char* k) { return property(mpv, (prefix+k).c_str()); };
            auto kind = read("type");
            if (kind != "audio" && kind != "sub") continue;
            auto id = read("id");
            auto code=read("lang");
            int language=languageIndex(code);
            auto title = wide(read("title"));
            bool sidecar=kind=="sub" && read("external")=="yes";
            if (kind=="sub" && !sidecar && language>0 && language!=arabic) {
                int score=arabicPriority(subtitleWords(title),read("forced")=="yes",read("default")=="yes",true);
                if(score && language==spoken) score+=16;
                else if (score && language==languageIndex("en")) score+=8;
                if (score>referenceScore) { referenceScore=score; reference=id; }
            }
            if (kind=="sub" && !sidecar) {
                auto words=subtitleWords(title);
                if (arabicTrack(code,words)) {
                    language=arabic;
                    if (arabicPriority(words,read("forced")=="yes",false,true)>0) dialogue=true;
                    if (preferred==0 || preferred==arabic) {
                        int score=arabicPriority(words,read("forced")=="yes",read("default")=="yes",preferred==0);
                        if (score>best) { match=id; best=score; }
                    }
                }
            }
            if (kind=="sub" && preferred>0 && preferred==language && match.empty() &&
                (sidecar || language!=arabic)) match=id;
            std::wstring lang=language?languages[language].name:wide(code);
            if (title.empty()) title = lang.empty() ?
                (kind == "audio" ? L"Audio " : L"Subtitles ") + wide(id) : lang;
            else if (!lang.empty() && title.find(lang) == std::wstring::npos) title = lang + L" · " + title;
            if (kind=="sub") {
                if (sidecar) {
                    auto file=wide(read("external-filename"));
                    std::replace(file.begin(),file.end(),L'/',L'\\');
                    if (arabicImports.contains(id) || providerFiles.contains(file)) {
                        if (id==selectedId) {
                            imported=true;
                            if (providerFiles.contains(file)) selectedProvider=providerFiles.at(file);
                        }
                        if (language!=arabic) title=L"Arabic - "+title;
                        language=arabic;
                    }
                    if (id==selectedId && language==arabic) selectedExternalArabic=true;
                    if (language==arabic && arabicPriority(subtitleWords(title),read("forced")=="yes",false,true)>0) {
                        dialogue=true;
                        // A full sidecar beats signs-only tracks. Embedded dialogue still wins.
                        if ((preferred==0 || preferred==arabic) && best<5) { best=5; match=id; }
                    }
                    if (!file.empty()) {
                        external[file]=id;
                        if (lang.empty()) title=std::filesystem::path(file).filename().wstring();
                    }
                    if (providerFiles.contains(file)) {
                        if (auto pos=title.find(L" - "); pos!=title.npos) title.replace(pos,3,L" · ");
                    } else title+=L" · External";
                }
                auto codec=read("codec");
                if (codec=="ass" || codec=="ssa") title+=L" · ASS/SSA";
            }
            bool selected = read("selected") == "yes" && !(kind=="sub" && monitoring && id==syncReference);
            if (kind == "sub" && selected) {
                client.subs.front().selected = false;
                client.captionLanguage=language?languages[language].name:L"On";
            }
            (kind == "audio" ? client.audio : client.subs).push_back({title,id,selected});
        }
        // A manual import owns the selection. It can still use the timing
        // engine without switching the preferred language or replacing it.
        if (preferred<0 && imported) { match=selectedId; best=5; }
        if (reference==match || GetEnvironmentVariableW(L"DEKOY_AUDIO_SYNC_ONLY",nullptr,0))
            reference.clear();
        if (best>=5 && !manualTiming && syncMode!=2) {
            if (syncTarget!=match || syncReference!=reference) {
                resetMonitor(mpv);
                if (syncMode==0) {
                    for (const auto& [file,id]:external)
                        if (id==match) {
                            try{
                                indexing=std::async(std::launch::async,[file]{
                                    SubtitleSync reader;
                                    reader.loadTimings(file);
                                    return std::move(reader.index);
                                });
                                indexingTrack=id;
                            }catch(...){} // A failed optional index must never stop playback.
                            break;
                        }
                }
            }
            syncTarget=match;
            syncReference=reference;
        } else if (!syncTarget.empty()) resetMonitor(mpv);
        tracksDirty = false;
        if (!match.empty()) {
            if (preferred!=0 && preferred!=arabic) preferred=-1;
            if (property(mpv,"sid")!=match) {
                if (mpv_set_property_string(mpv,"sid",match.c_str())<0) { preferred=-1; notice(L"Language unavailable"); }
                else tracksDirty=true;
            }
        }
    }

public:
    const SubtitleSync& syncState() const { return sync; }
    void searchStatus(bool ready,bool done) {
        if (done && !finished && requested) notice(attached?L"Choose a track in Subtitles":L"No Arabic matches from enabled providers");
        finished=done;
        client.canSearch=ready && !done && !requested && !attached;
    }
    bool needsArabic() const {
        return known && !tracksDirty && !finished && !attached && (requested || (!dialogue && (preferred==0 || preferred==languageIndex("ar"))));
    }
    const std::string& provider() const { return selectedProvider; }
    bool externalArabic() const { return selectedExternalArabic; }
    bool arabicCue(mpv_handle* mpv) const {
        if (!externalArabic() && syncTarget.empty()) return false;
        auto text=wide(property(mpv,"sub-text"));
        return std::any_of(text.begin(),text.end(),[](wchar_t c){ return c>=0x621 && c<=0x64a; });
    }
    void attachArabic(mpv_handle* mpv,const std::string& token,bool tosho=false,bool subdl=false,bool subsource=false,bool wyzie=false,bool alternate=false) {
        if (tracksDirty) tracks(mpv);
        if (alternate ? !attached : attached) return;
        std::error_code error;
        auto dir=std::filesystem::temp_directory_path(error);
        if (error) return;
        auto file=(dir/("dekoy-"+token+".ar.srt")).u8string();
        const char* cmd[]={"sub-add",reinterpret_cast<const char*>(file.c_str()),(alternate || requested || !needsArabic())?"auto":"select",wyzie?"Arabic - Wyzie":subsource?"Arabic - SubSource":subdl?"Arabic - SubDL":tosho?"Arabic - AnimeTosho":"Arabic - OpenSubtitles","ara",nullptr};
        if (mpv_command(mpv,cmd)>=0) {
            providerFiles[std::filesystem::path(file).wstring()]=wyzie?"wyzie":subsource?"subsource":
                subdl?"subdl":tosho?"animetosho":"opensubtitles";
            attached=true;
            tracksDirty=true;
        }
    }
    void enqueue(std::string key, std::string value) {
        std::lock_guard guard(lock);
        if (!pending.empty() && pending.back().key == key && (key == "volume" || key == "time-pos"))
            pending.pop_back();
        pending.push_back({std::move(key),std::move(value)});
    }
    std::atomic<bool> previewEnabled{false};
    std::atomic<bool> statsEnabled{false};
    void refresh(Snapshot& out) {
        std::lock_guard guard(lock);
        if (unread) {
            out=latest;
            unread=false;
        }
    }
    Snapshot snapshot() {
        std::lock_guard guard(lock);
        return latest;
    }
    void initialSyncMode(int mode) { syncMode=mode; }
    void prefer(int n) { preferred=n; tracksDirty=true; }
    void watch(mpv_handle* mpv) {
        tracksDirty = true;
        external.clear();
        arabicImports.clear();
        check(mpv_observe_property(mpv, 10, "track-list", MPV_FORMAT_NONE), "observe tracks");
    }
    void changed() { tracksDirty = true; }

    bool dispatch(mpv_handle* mpv, PlayerVolume& volume) {
        std::deque<Action> work;
        {
            std::lock_guard guard(lock);
            work.swap(pending);
        }
        for (auto& a : work) {
            int result;
            if (a.key=="find-arabic") {
                if (client.canSearch) {
                    requested=true;
                    notice(L"Searching for Arabic subtitles...");
                }
                continue;
            }
            if (a.key=="autosync") {
                int mode=std::stoi(a.value);
                if (mode<0 || mode>2) continue;
                if (manualTiming && mode!=2) {
                    if (mpv_set_property_string(mpv,"sub-delay","0")<0) {
                        notice(L"Could not reset manual timing");
                        continue;
                    }
                    manualTiming=false;
                }
                resetMonitor(mpv);
                syncMode=mode;
                tracksDirty=true;
                continue;
            }
            if (a.key=="sub-delay") {
                manualTiming=true;
                endMonitor(mpv);
                sync={};
            }
            if (a.key=="sid" || a.key=="language") resetMonitor(mpv);
            if (a.key=="language") {
                prefer(std::stoi(a.value));
                continue;
            }
            if (a.key=="sub-add") {
                // Explicitly reuse already attached sidecars, including UTF-8 Windows paths.
                auto file=wide(a.value);
                auto loaded=std::find_if(external.begin(),external.end(),[&](const auto& entry) {
                    return !_wcsicmp(entry.first.c_str(),file.c_str());
                });
                const char* cmd[]={"sub-add",a.value.c_str(),"cached",nullptr};
                int status=loaded!=external.end()
                    ?mpv_set_property_string(mpv,"sid",loaded->second.c_str())
                    :mpv_command(mpv,cmd);
                if (status<0) { notice(L"Could not load subtitle file"); continue; }
                resetMonitor(mpv);
                preferred=-1;
                tracksDirty=true;
                client.error.clear();
                const auto id=property(mpv,"sid");
                if (id!="no" && id!="unavailable" && importedArabic(file))
                    arabicImports.insert(id);
                continue;
            }
            if (a.key=="sid") preferred=-1;
            if (a.key == "cycle") {
                const char* cmd[] = {"cycle", a.value.c_str(), nullptr};
                result = mpv_command(mpv,cmd);
            } else result = mpv_set_property_string(mpv,a.key.c_str(),a.value.c_str());
            if (result>=0 && a.key=="volume") {
                double level;
                if (mpv_get_property(mpv,"volume",MPV_FORMAT_DOUBLE,&level)>=0) volume.changed(level);
            }
            if (a.key == "aid" || a.key == "sid") tracksDirty = true;
            if (result < 0) {
                client.error = L"Unavailable for this video";
                errorUntil = GetTickCount64() + 2000;
            }
        }
        return !work.empty();
    }

    const Snapshot& publish(mpv_handle* mpv, double time,const EpisodeCues& cues,bool next,const Bridge& bridge,
                            audio::Mono& mono,audio::Speech& speech,bool seek) {
        auto number = [&](const char* key, double fallback) {
            double v{};
            return mpv_get_property(mpv,key,MPV_FORMAT_DOUBLE,&v) >= 0 && std::isfinite(v) ? v : fallback;
        };
        auto flag = [&](const char* key) {
            int v{};
            return mpv_get_property(mpv,key,MPV_FORMAT_FLAG,&v) >= 0 && v != 0;
        };
        const auto& transfer=bridge.transfer;
        client.series=wide(bridge.series);
        client.accent=bridge.accent;
        client.episode=wide(bridge.episode);
        client.transfer=transfer;
        if (transfer.peers>=0) {
            client.cache=number("demuxer-cache-duration",-1);
            client.height=int(std::clamp(number("height",0),0.,65536.));
        }
        if (!statsEnabled) {
            nextStats=0;
            client.stats={};
        } else if (GetTickCount64()>=nextStats) {
            nextStats=GetTickCount64()+450;
            auto& v=client.stats;
            v.width=int(std::clamp(number("width",0),0.,65536.));
            v.height=int(std::clamp(number("height",0),0.,65536.));
            v.fps=number("container-fps",0);
            v.syncMs=number("avsync",NAN)*1000;
            v.drops=-1;
            mpv_get_property(mpv,"frame-drop-count",MPV_FORMAT_INT64,&v.drops);
            v.decoder=property(mpv,"hwdec-current");
            v.codec=property(mpv,"video-format");
        }
        client.time = time;
        client.duration = flag("seekable") ? number("duration",0) : 0;
        client.paused = flag("pause");
        client.muted = flag("mute");
        client.buffering = flag("paused-for-cache");
        client.volume = number("volume",100);
#ifdef DEKOY_UI_TEST
        client.text=property(mpv,"sub-text");
        client.style=property(mpv,"sub-ass-override");
        client.font=property(mpv,"sub-font");
        client.size=number("sub-font-size",0);
#else
        if (previewEnabled) client.text=property(mpv,"sub-text");
        else client.text.clear();
#endif
        client.speed = number("speed",1);
        client.chapters=cues.chapters;
        for (auto range:{cues.intro.valid(client.duration)?cues.intro:cues.onlineIntro,
                         cues.outro.valid(client.duration)?cues.outro:cues.onlineOutro}) {
            if (!range.valid(client.duration)) continue;
            for (double mark:{range.start,range.end}) {
                if (mark<=0 || mark>=client.duration) continue;
                auto it=std::lower_bound(client.chapters.begin(),client.chapters.end(),mark);
                if (it==client.chapters.end() || *it!=mark) client.chapters.insert(it,mark);
            }
        }
        client.prompt=cues.at(time,client.duration,client.speed,next);
        int64_t aid=0;
        mpv_get_property(mpv,"aid",MPV_FORMAT_INT64,&aid);
        if(aid!=syncAudio){
            syncAudio=aid;
            resetMonitor(mpv);
            tracksDirty=true;
        }
        if (tracksDirty) tracks(mpv);
        static const bool probeSpeech=GetEnvironmentVariableW(L"DEKOY_VAD_PROBE",nullptr,0)!=0;
        speech.enable((needsSpeech() || probeSpeech) && !client.muted && aid>0);
        mono.update(time,client.speed,aid,!client.paused&&!client.buffering,seek);
        auto vad=speech.snapshot(mono.epoch());
        monitor(mpv,time,vad,mono.epoch());
        client.timing=describeSync(mono.available() && vad.ready);
        client.delay=number("sub-delay",0);
        client.autoDelay=sync.correction;
        if (GetTickCount64() >= errorUntil) client.error.clear();
        std::lock_guard guard(lock);
        latest = client;
        unread=true;
        return client;
    }
};
} // namespace ui
