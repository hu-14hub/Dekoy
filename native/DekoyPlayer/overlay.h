#pragma once
#include "canvas.h"
#include "anime4k.h"
#include "controls.h"

namespace ui {
enum Control { None, Back, Stats, Mute, Volume, Rewind, Play, Forward, Hdr, Enhancement, Audio, Captions, Speed, SubSettings, SyncMenu, Languages, ParentMenu, Full, Previous, Next, Skip, CancelNext, Seek, Pip, Item };
struct Hit { Control id; Rect area; int index = -1; };

// Render-thread measurements. Exclude redraws, repeats and occluded presents.
struct PlaybackTiming {
    using Clock=std::chrono::steady_clock;
    Clock::time_point start{},last{},sampled{};
    unsigned frames=0;
    double fps=0,gpuMs=0;
    void present() {
        auto now=Clock::now();
        if (now-last>std::chrono::milliseconds(500)) {
            start=last=now;
            frames=0;
            fps=0;
            return;
        }
        last=now;
        ++frames;
        double elapsed=std::chrono::duration<double>(now-start).count();
        if (elapsed>=1) {
            fps=frames/elapsed;
            frames=0;
            start=now;
        }
    }
    void sample(unsigned us) {
        auto now=Clock::now();
        gpuMs=now-sampled>std::chrono::seconds(1) ? us*.001 : .8*gpuMs+.2*us*.001;
        sampled=now;
    }
    bool recent(Clock::time_point t) const { return Clock::now()-t<std::chrono::seconds(1); }
};

class Overlay {
    std::vector<Hit> hits;
    std::vector<Choice> rates, captions, settings, languageList, presets;
    std::vector<Choice> syncChoices={{L"Automatic","0"},{L"Offset only","1"},{L"Off","2"},{L"Analyze again","retry"}};
    std::wstring message;
    ULONGLONG messageUntil=0;
public:
    void feedback(std::wstring text) {
        message=std::move(text);
        messageUntil=GetTickCount64()+1800;
        reveal();
    }
private:
    void adjust(int row,int delta) {
        using P=SubtitlePrefs;
        if (row==P::Reset) {
            for (int i=P::Delay;i<P::Reset;++i) if (i!=P::AutoSync) adjust(i,0);
            feedback(L"Appearance and sync reset");
            return;
        }
        // Only an explicit appearance edit takes ownership of authored ASS styles.
        if (delta && row>=P::Size && row<=P::Position && !prefs.value[P::Override])
            adjust(P::Override,1);
        int& v=prefs.value[row];
        if (row==P::Delay) {
            manualSync=true;
            v=delta?std::clamp(v+delta,-6000,6000):0;
            change("sub-delay",v/10.);
            if (menu!=SubSettings) feedback(L"Subtitle sync  "+prefs.label(row));
            return;
        }
        if (row==P::LanguageRow) {
            mailbox.enqueue("language",std::to_string(v));
        } else {
            int count=prefs.count(row);
            v=delta?(v+delta+count)%count:0;
            mailbox.enqueue(P::settings[row].property,prefs.option(row,raised));
        }
        if (!prefs.save(row)) feedback(L"Setting applies to this session only");
    }
    void picker() {
        menu=None;
        auto path=pickSubtitle(window);
        if (!path.empty()) loadSub(path);
        else if (CommDlgExtendedError()) feedback(L"Could not open file picker");
    }
    std::vector<Choice> videoOutput{{L"Cinematic HDR",""}};
    Control menu = None, drag = None, focus = None;
    POINT moveAnchor{};
    int cursor = 0, first = 0;
    float mx = -1, my = -1, scale = 1;
    Rect timeline{}, volumeBar{};
    Snapshot data;
    bool manualSync=false;
    ULONGLONG activity = GetTickCount64(), hoverStart = activity;
    bool visible = true, raised = false, shifted = false;
    float opacity = 1;

    // Fade control ink independently of the video and overlay opacity.
    static constexpr UINT_PTR surfaceClick=0xDE41;
    static constexpr UINT_PTR hoverTimer=0xDE40;
    struct Tint {
        float from=0, target=0;
        ULONGLONG start=0;
    };
    Tint tints[Item]{};
    ULONGLONG animateUntil=0;
    UINT highlight(UINT original=0x72caff) const {
        return data.accent==0xffffff ? original : data.accent;
    }
    float hoverAmount(Control id,bool hot) {
        auto& state=tints[id];
        auto now=GetTickCount64();
        float t=std::min(1.f,float(now-state.start)/160.f);
        float value=state.from+(state.target-state.from)*t*(2-t);
        if ((state.target>0)!=hot) {
            state={value,hot?1.f:0.f,now};
            if (window && !animateUntil) SetTimer(window,hoverTimer,16,nullptr);
            animateUntil=now+160;
        }
        return value;
    }
    UINT tint(Control id,bool hot) {
        const float value=hoverAmount(id,hot);
        const UINT base=id==Volume?data.accent:0xffffff;
        const UINT blue=highlight();
        auto channel=[&](int shift) {
            float a=(base>>shift)&255, b=(blue>>shift)&255;
            return UINT(a+(b-a)*value+.5f)<<shift;
        };
        return channel(16)|channel(8)|channel(0);
    }

    Hit hit() const {
        for (auto it=hits.rbegin();it!=hits.rend();++it) {
            auto r=it->area;
            if (it->id==Item && menu==None) continue;
            if (mx>=r.left && mx<r.right && my>=r.top && my<r.bottom) return *it;
        }
        return {None,{}};
    }
    const std::vector<Choice>& choices() const {
        if (menu==Hdr) return videoOutput;
        if (menu==Enhancement) return presets;
        if (menu==Audio) return data.audio;
        if (menu==Captions) return captions;
        if (menu==SyncMenu) return syncChoices;
        if (menu==SubSettings) return settings;
        if (menu==Languages) return languageList;
        return rates;
    }
    static float fraction(float x,Rect r) {
        return std::clamp((x-r.left)/std::max(1.f,r.right-r.left),0.f,1.f);
    }
    void reveal() {
        activity=GetTickCount64();
        visible=true;
        opacity=1;
    }
    void change(const char* key,double v) { mailbox.enqueue(key,std::to_string(v)); }
    void seek(double value) {
        if (data.duration>0) change("time-pos",std::clamp(value,0.,std::max(0.,data.duration-.05)));
    }
    bool directSync=false;
    void updateCaptions() {
        captions=data.subs;
        captions.push_back({L"AutoSync","sync"});
        if (data.canSearch) captions.push_back({L"Find Arabic subtitles","find-arabic"});
        captions.push_back({L"Add subtitle file…","file"});
        captions.push_back({L"Subtitle settings","settings"});
    }
    void open(Control id) {
        if (id==Captions) updateCaptions();
        menu=menu==id?None:id;
        messageUntil=0;
        mx=my=-1;
        cursor=first=0;
        if (menu!=None) {
            const auto& list=choices();
            for (size_t n=0;n<list.size();++n) if (list[n].selected) cursor=int(n);
        }
    }
    void parent() {
        if (menu==SyncMenu && directSync) { open(Captions); cursor=int(data.subs.size()); }
        else if (menu==SyncMenu) { open(SubSettings); cursor=SubtitlePrefs::AutoSync; }
        else if (menu==Languages) open(SubSettings);
        else if (menu==SubSettings) open(Captions);
        else menu=None;
    }
    void choose(int index,int direction=1) {
        if (index<0 || index>=int(choices().size())) return;
        if (menu==Hdr) {
            const bool enabled=color.mode!=hdr::Cinematic;
            color.mode=enabled?hdr::Cinematic:hdr::Auto;
            if (!prefs.ini.empty()) {
                auto file=prefs.ini.parent_path()/L"video.ini";
                std::error_code ec;
                std::filesystem::create_directories(file.parent_path(),ec);
                if (ec || !WritePrivateProfileStringW(L"Video",L"HDR",enabled?L"3":L"0",file.c_str()))
                    feedback(L"HDR preference could not be saved");
            }
            return;
        }
        if (menu==Enhancement) {
            enhancement.requested=static_cast<anime4k::Preset>(index);
            menu=None;
            return;
        }
        if (menu==Captions) {
            if (choices()[index].value=="sync") { directSync=true; return open(SyncMenu); }
            if (choices()[index].value=="find-arabic") {
                menu=None;
                return mailbox.enqueue("find-arabic","");
            }
            if (choices()[index].value=="file") return picker();
            if (choices()[index].value=="settings") return open(SubSettings);
        }
        if (menu==SyncMenu) {
            int& mode=prefs.value[SubtitlePrefs::AutoSync];
            if (index<3) mode=index;
            else if (mode==2) mode=0;
            if (mode!=2) manualSync=false;
            mailbox.enqueue("autosync",std::to_string(mode));
            cursor=index;
            if (!prefs.save(SubtitlePrefs::AutoSync)) feedback(L"Setting applies to this session only");
            return;
        }
        if (menu==SubSettings) {
            cursor=index;
            if (index==SubtitlePrefs::AutoSync) { directSync=false; return open(SyncMenu); }
            if (index==SubtitlePrefs::LanguageRow) return open(Languages);
            adjust(index,direction);
            return;
        }
        if (menu==Languages) {
            prefs.value[SubtitlePrefs::LanguageRow]=index;
            adjust(SubtitlePrefs::LanguageRow,0);
            return parent();
        }
        mailbox.enqueue(menu==Speed?"speed":menu==Audio?"aid":"sid",choices()[index].value);
        menu=None;
    }
    void activate(HWND hwnd,Control id) {
        switch(id) {
        case Stats:
            statistics=!statistics;
            mailbox.statsEnabled=statistics;
            timing={};
            break;
        case Skip:
            if (available(Skip)) change("time-pos",data.prompt.target);
            focus=None;
            break;
        case CancelNext:
            if (available(CancelNext)) *canceled=true;
            focus=None;
            break;
        case Previous: case Next:
            if (available(id)) {
                destination=id==Next?"next":"previous";
                PostMessageW(hwnd,WM_CLOSE,0,0);
            }
            break;
        case Back: PostMessageW(hwnd,WM_CLOSE,0,0); break;
        case Play: mailbox.enqueue("cycle","pause"); break;
        case Mute: mailbox.enqueue("cycle","mute"); break;
        case Rewind: seek(data.time-seekStep); break;
        case Forward: seek(data.time+seekStep); break;
        case Full: PostMessageW(hwnd,WM_APP+4,!fullscreen,0); break;
        case Pip: PostMessageW(hwnd,WM_APP+6,0,0); break;
        case Hdr: case Enhancement: case Audio: case Captions: case Speed: open(id); break;
        default: break;
        }
    }
    void adjustVolume(double v) {
        if (data.muted && v>0) mailbox.enqueue("mute","no");
        change("volume",std::clamp(v,0.,100.));
    }

public:
    int seekStep=10;
    hdr::State color;
    struct HdrIndicator { const wchar_t* label; UINT ink; };
    HdrIndicator hdrIndicator() const {
        return color.mode==hdr::Cinematic ? HdrIndicator{L"HDR",highlight()} : HdrIndicator{L"SDR",0xffffff};
    }
    void loadVideoOutput() {
        if (prefs.ini.empty()) return;
        const auto file=prefs.ini.parent_path()/L"video.ini";
        // Preserve the previous Cinematic preference. Other saved modes start off.
        color.mode=GetPrivateProfileIntW(L"Video",L"HDR",0,file.c_str())==3?hdr::Cinematic:hdr::Auto;
    }
    Mailbox mailbox;
    anime4k::Controller enhancement;
    void presetChanged(anime4k::Preset mode,bool ok) {
        for (int i=0;i<anime4k::Count;++i) presets[i].selected=i==mode;
        if (menu==Enhancement) cursor=mode;
        if (!ok) feedback(L"Anime4K preset unavailable");
        else if (menu!=Enhancement) feedback(std::wstring(L"Anime4K · ")+anime4k::names[mode]);
    }
    void initializePresets(mpv_handle* mpv) {
        enhancement.configure(mpv);
        for (int i=0;i<anime4k::Count;++i) presets[i].selected=i==enhancement.active;
    }
    SubtitlePrefs prefs;
    void loadSub(const std::filesystem::path& path) {
        if (!subtitleFile(path)) {
            feedback(L"Choose a local SRT, ASS, SSA or VTT file");
            return;
        }
        auto utf8=path.lexically_normal().make_preferred().u8string();
        mailbox.enqueue("sub-add",std::string(utf8.begin(),utf8.end()));
        menu=None;
        reveal();
    }
    std::atomic<int>* navigation=nullptr;
    std::atomic<bool>* canceled=nullptr;
    const char* destination=nullptr;
    bool statistics=false;
    PlaybackTiming timing;
    bool available(Control id) const {
        if (id==Skip) return data.prompt.target>data.time;
        if (id==CancelNext) return canceled && !*canceled && data.prompt.countdown>0;
        if (id!=Previous && id!=Next) return true;
        return navigation && (navigation->load() & (id==Previous?1:2));
    }
    std::wstring title;
    bool fullscreen=false;
    bool pip=false;
    void setPip(bool enabled) {
        pip=enabled;
        KillTimer(window,surfaceClick);
        if (GetCapture()==window) ReleaseCapture();
        menu=focus=drag=None;
        statistics=mailbox.statsEnabled=false;
        hits.clear();
        mx=my=-1;
        reveal();
    }
    Overlay() {
        for (auto name:anime4k::names) presets.push_back({name,""});
        for (const auto& row:SubtitlePrefs::settings) settings.push_back({row.label,""});
        for (const auto& lang:languages) languageList.push_back({lang.name,""});
        for (auto s : {"0.5","0.75","1","1.25","1.5","1.75","2"})
            rates.push_back({wide(s)+L"×",s,false});
    }
#ifdef DEKOY_UI_TEST
    bool menuItem(Control expected,int index,POINT& pt) const {
        if (menu!=expected) return false;
        for (auto& h:hits) if (h.id==Item && h.index==index) {
            pt={LONG((h.area.left+h.area.right)*scale/2),LONG((h.area.top+h.area.bottom)*scale/2)};
            return true;
        }
        return false;
    }
    bool showPresets() const { return menu==Enhancement; }
    bool selectedPreset(int index) const { return presets[index].selected; }
#endif
    bool hidden() const { return !visible; }
    bool tick() {
        bool hold=data.paused||data.buffering||drag!=None||menu!=None||focus!=None||!data.error.empty();
        if (hold) activity=GetTickCount64();
        auto elapsed=GetTickCount64()-activity;
        float next=std::clamp((3240.f-float(elapsed))/240.f,0.f,1.f);
        bool changed=next!=opacity;
        opacity=next;
        visible=opacity>0;
        if (changed&&!visible) {
            POINT pt{};
            GetCursorPos(&pt);
            if (WindowFromPoint(pt)==window) SetCursor(nullptr);
        }
        return changed;
    }
    HWND window=nullptr;
    bool key(HWND hwnd,WPARAM code) {
        if (code=='H') { open(Hdr); reveal(); return true; }
        if (code=='G') { open(Enhancement); reveal(); return true; }
        if (code=='L') { picker(); return true; }
        if (code==VK_OEM_4 || code==VK_OEM_6 || code==VK_BACK) {
            adjust(SubtitlePrefs::Delay,code==VK_BACK?0:code==VK_OEM_4?-1:1);
            reveal();
            return true;
        }
        if (menu!=None) {
            mx=my=-1;
            int count=int(choices().size());
            if (code==VK_ESCAPE) parent();
            else if (menu==SubSettings && (code==VK_LEFT||code==VK_RIGHT)) choose(cursor,code==VK_LEFT?-1:1);
            else if (code==VK_RETURN||code==VK_SPACE) choose(cursor);
            else if (code==VK_UP||code==VK_DOWN)
                cursor=std::clamp(cursor+(code==VK_UP?-1:1),0,std::max(count-1,0));
            else if (code==VK_HOME||code==VK_END) cursor=code==VK_HOME?0:std::max(0,count-1);
            else return false;
        } else if (code=='D' && available(Stats)) activate(hwnd,Stats);
        else if (code==VK_ESCAPE && statistics) activate(hwnd,Stats);
        else if (code==VK_TAB) {
            constexpr Control order[]={Stats,Hdr,Enhancement,Back,Rewind,Play,Forward,Skip,CancelNext,Seek,Previous,Next,Mute,Volume,Speed,Audio,Captions,Pip,Full};
            constexpr int n=int(std::size(order));
            int index=int(std::find(order,order+n,focus)-order);
            bool reverse=GetKeyState(VK_SHIFT)<0;
            do {
                index=index==n?(reverse?n-1:0):(index+n+(reverse?-1:1))%n;
                focus=order[index];
            } while (!available(focus) || (pip && (focus==Stats||focus==Hdr||focus==Enhancement||
                       focus==Previous||focus==Next||focus==Speed||focus==Audio||focus==Captions)));
        } else if (code==VK_ESCAPE && focus!=None) focus=None;
        else if (code==VK_RETURN && focus!=None) activate(hwnd,focus);
        else if (code==VK_SPACE||code=='K') activate(hwnd,Play);
        else if (code=='M') activate(hwnd,Mute);
        else if (code=='A') open(Audio);
        else if (code=='C') open(Captions);
        else if (code=='S') open(Speed);
        else if (code=='I' && available(Skip)) activate(hwnd,Skip);
        else if (code=='X' && available(CancelNext)) activate(hwnd,CancelNext);
        else if (code=='N') activate(hwnd,Next);
        else if (code=='P') activate(hwnd,Previous);
        else if (code=='F') activate(hwnd,Full);
        else if (code==VK_UP||code==VK_DOWN) adjustVolume(data.volume+(code==VK_UP?5:-5));
        else if (code==VK_LEFT||code==VK_RIGHT) {
            if (focus==Volume) adjustVolume(data.volume+(code==VK_RIGHT?5:-5));
            else activate(hwnd,code==VK_LEFT?Rewind:Forward);
        } else return false;
        reveal();
        return true;
    }

    bool pointer(HWND hwnd,UINT msg,WPARAM w,LPARAM l) {
        if (msg==WM_TIMER && w==surfaceClick) {
            KillTimer(hwnd,surfaceClick);
            activate(hwnd,Play);
            return true;
        }
        if (msg==WM_TIMER && w==hoverTimer) {
            if (GetTickCount64()>=animateUntil) {
                KillTimer(hwnd,hoverTimer);
                animateUntil=0;
            }
            return true;
        }
        if (msg==WM_MOUSELEAVE && drag==None) {
            mx=my=-1;
            return true;
        }
        if (msg==WM_MOUSEMOVE && mx<0) {
            TRACKMOUSEEVENT tracking{sizeof(TRACKMOUSEEVENT),TME_LEAVE,hwnd,0};
            POINT screen{};
            if (GetCursorPos(&screen) && WindowFromPoint(screen)==hwnd) TrackMouseEvent(&tracking);
        }
        if (msg==WM_CAPTURECHANGED) {
            drag=None;
            return false;
        }
        if (msg==WM_MOUSEWHEEL) {
            int direction=GET_WHEEL_DELTA_WPARAM(w)>0?1:-1;
            if (menu==None) adjustVolume(data.volume+direction*5);
            else cursor=std::clamp(cursor-direction,0,std::max(0,int(choices().size())-1));
            reveal();
            return true;
        }
        float x=GET_X_LPARAM(l)/scale, y=GET_Y_LPARAM(l)/scale;
        if (msg==WM_MOUSEMOVE && x==mx && y==my) return false;
        if (msg!=WM_MOUSEMOVE && msg!=WM_LBUTTONDOWN && msg!=WM_LBUTTONUP &&
            msg!=WM_LBUTTONDBLCLK) return false;
        auto old=hit();
        mx=x; my=y; focus=None;
        reveal();
        // Move by the pointer delta in client pixels. Keep the main message
        // loop running so frame updates and session shutdown are never blocked.
        if (drag==Pip) {
            if (msg==WM_LBUTTONUP) {
                drag=None;
                ReleaseCapture();
            } else if (msg==WM_MOUSEMOVE) {
                RECT bounds{};
                GetWindowRect(hwnd,&bounds);
                SetWindowPos(hwnd,nullptr,bounds.left+GET_X_LPARAM(l)-moveAnchor.x,
                    bounds.top+GET_Y_LPARAM(l)-moveAnchor.y,0,0,SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE);
                mx=moveAnchor.x/scale;
                my=moveAnchor.y/scale;
            }
            return true;
        }
        auto target=hit();
        if (target.id!=old.id) hoverStart=activity;
        SetCursor(LoadCursorW(nullptr,target.id!=None?IDC_HAND:IDC_ARROW));
        if (msg==WM_LBUTTONDBLCLK) {
            KillTimer(hwnd,surfaceClick);
            if (target.id==None && menu==None) activate(hwnd,Full);
            return true;
        }
        if (msg==WM_LBUTTONDOWN) {
            if (menu!=None) {
                if (target.id==ParentMenu) parent();
                else if (target.id==Item) {
                    float offset=target.area.right-mx;
                    choose(target.index,menu==SubSettings && offset>=32 && offset<66?-1:1);
                }
                else if (target.id==Hdr||target.id==Enhancement||target.id==Audio||target.id==Speed||target.id==Captions) open(target.id);
                else {
                    menu=None;
                    if (target.id!=None && target.id!=Seek && target.id!=Volume) activate(hwnd,target.id);
                }
            } else if (target.id==None && pip) {
                drag=Pip;
                moveAnchor={GET_X_LPARAM(l),GET_Y_LPARAM(l)};
                SetCapture(hwnd);
            } else if (target.id==None) {
                // Wait only for bare video clicks so double-click fullscreen preserves playback.
                SetTimer(hwnd,surfaceClick,GetDoubleClickTime(),nullptr);
            } else if (target.id==Seek || target.id==Volume) {
                drag=target.id;
                SetCapture(hwnd);
            } else activate(hwnd,target.id);
        }
        if (drag==Volume) adjustVolume(fraction(mx,volumeBar)*100);
        if (msg==WM_LBUTTONUP && drag!=None) {
            if (drag==Seek) seek(fraction(mx,timeline)*data.duration);
            drag=None;
            ReleaseCapture();
        }
        return true;
    }

    void draw(Canvas& c,UINT pixelsX,UINT pixelsY);
};

inline void Overlay::draw(Canvas& c,UINT pixelsX,UINT pixelsY) {
    mailbox.previewEnabled=menu==SubSettings;
    mailbox.refresh(data);
    const UINT blue=highlight();
    for (int i=0;i<3;++i) syncChoices[i].selected=i==prefs.value[SubtitlePrefs::AutoSync];
    syncChoices[3].label=prefs.value[SubtitlePrefs::AutoSync]==2?L"Enable and analyze":
        manualSync?L"Resume AutoSync":L"Analyze again";
    if (!manualSync) prefs.value[SubtitlePrefs::Delay]=int(std::round(data.autoDelay*10));
    if (menu==Captions) updateCaptions();
    for (size_t n=0;n<languageList.size();++n)
        languageList[n].selected=int(n)==prefs.value[SubtitlePrefs::LanguageRow];
    if (!available(focus)) focus=None;
    tick();
    // Move text subtitles above the transport while controls are showing.
    bool lift=visible && menu!=SubSettings && !data.subs.empty() && !data.subs.front().selected;
    if (lift!=raised) {
        mailbox.enqueue("sub-pos",prefs.option(SubtitlePrefs::Position,lift));
        raised=lift;
    }
    bool shift=lift && menu!=None;
    if (shift!=shifted) {
        mailbox.enqueue("sub-align-x",shift?"left":"center");
        shifted=shift;
    }
    const bool skip=available(Skip), countdown=available(CancelNext);
    hits.clear();
    const bool showStats=statistics && available(Stats) && menu==None;
    if (!visible && !skip && !countdown && !showStats) return;
    scale=std::min({pixelsX/760.f,pixelsY/350.f,
        std::clamp(std::min(pixelsX/1360.f,pixelsY/765.f),1.f,1.85f)});
    const bool mini=pip && menu==None && !showStats;
    if (mini) scale=std::min(pixelsX/540.f,pixelsY/300.f);
    float w=pixelsX/scale,h=pixelsY/scale;
    using Icon=Canvas::Symbol;
    const bool cinema=w>=1100 && h>=600;
    const float y=h-(mini?27:cinema?h*.032f+21:43),bar=y-(mini?29:cinema?37:35),mid=w/2,margin=w*.04f;
    const bool compact=w<950;
    // Reserve a lane above the timeline for transport and simultaneous prompts.
    const bool streamCard=showStats && data.transfer.peers>=0 &&
        !(h<375 && skip) && !(h<450 && countdown);
    auto drawStats=[&]{
        if (!showStats) return;
        const auto& v=data.stats;
        const auto& t=data.transfer;
        auto number=[](double n) {
            wchar_t buf[48]{};
            swprintf(buf,48,L"%.1f",n);
            return std::wstring(buf);
        };
        auto size=[](UINT x,UINT y) { return std::to_wstring(x)+L"×"+std::to_wstring(y); };
        const std::wstring missing=L"—";
        bool running=!data.paused && !data.buffering;
        auto source=v.width && v.height ? size(v.width,v.height) : missing;
        auto fps=v.fps>0 ? number(v.fps) : missing;
        auto shown=running && timing.fps && timing.recent(timing.last) ? number(timing.fps) : missing;
        auto gpu=running && timing.gpuMs && timing.recent(timing.sampled) ? number(timing.gpuMs)+L" ms" : missing;
        auto decoder=v.decoder=="no" ? L"Software" : wide(v.decoder);
        auto codec=wide(v.codec);
        auto mode=std::wstring(presets[anime4k::Automatic].selected?L"Auto · ":L"")+anime4k::names[enhancement.effective.load()];
        c.begin(scale,1,w,h,false);
        // Keep the statistics aligned with the player header and clear of the timeline.
        const bool stacked=h>=560;
        const float width=332, row=stacked?24:18, head=stacked?42:34;
        const float start=cinema?h*.12f:stacked?90:78;
        const float origin=cinema?w-margin-width:margin;
        auto trailing=[&](const std::wstring& text,Rect area,int font,UINT ink=0xffffff) {
            c.text(text,area,font,false,1,false,ink,true);
        };
        auto card=[&](float x,float top,float height,const std::wstring& title,const std::wstring& value) {
            c.glass(RectF(x,top,x+width,top+height),false);
            c.text(title,RectF(x+17,top,x+width-162,top+head),stacked?18:16,true);
            trailing(value,RectF(x+width-161,top,x+width-17,top+head),14,blue);
            c.line(x+17,top+head,x+width-17,top+head,1,.13f);
        };
        const float height=head+6*row+14;
        card(origin,start,height,L"Playback stats",L"Anime4K · "+mode);
        auto metric=[&](int index,const wchar_t* label,const std::wstring& value) {
            float y=start+head+7+index*row;
            c.text(label,RectF(origin+17,y,origin+103,y+row),13,true,.68f);
            trailing(value,RectF(origin+104,y,origin+width-17,y+row),13);
        };

        metric(0,L"Resolution",source+L"  →  "+size(pixelsX,pixelsY));
        metric(1,L"FPS",fps+L" source  /  "+shown+L" presented");
        metric(2,L"GPU",gpu+L"  ·  "+(v.drops<0?missing:std::to_wstring(v.drops))+L" dropped");
        metric(3,L"Decoder",(codec.empty()?missing:codec)+L"  ·  "+(decoder.empty()?missing:decoder));
        metric(4,L"A/V sync",running && std::isfinite(v.syncMs)?number(v.syncMs)+L" ms":missing);
        metric(5,L"Output",color.output());
        if (!streamCard) { c.end(); return; }
        const auto speed=std::to_wstring(t.kib)+L" KiB/s";
        const auto peers=std::to_wstring(t.peers)+(t.peers==1?L" peer":L" peers");
        const auto cache=data.cache>=0?std::to_wstring(int(data.cache))+L"s buffered":L"";
        const auto quality=data.height>0?std::to_wstring(data.height)+L"p":L"";
        const auto group=wide(t.group);
        const float x=stacked?origin:margin+width+12, top=stacked?start+height+12:start;
        card(x,top,head+row*(t.providers?4:2)+27,group.empty()?L"Smart stream":group,quality);
        const float left=x+17,right=x+width-17,y=top+head+6;
        c.text(peers,RectF(left,y,left+126,y+row),14,true);
        trailing(speed,RectF(left+126,y,right,y+row),14);
        c.text(std::to_wstring(t.percent)+L"% downloaded",RectF(left,y+row,left+146,y+2*row),13,true,.8f);
        trailing(cache,RectF(left+146,y+row,right,y+2*row),13,0xc2c2ca);
        float track=y+2*row+4;
        c.box(RectF(left,track,right,track+4),2,.2f);
        if (t.percent) c.box(RectF(left,track,left+(right-left)*t.percent/100,track+4),2,1,0x56bfff);
        if (t.providers) {
            // Separate the indexers from the swarm counters, even on compact windows.
            std::wstring source;
            const wchar_t* names[]={L"TsukiHime",L"AnimeTosho",L"Nyaa",L"nekoBT",L"AniRena"};
            for (int i=0;i<5;i++) if (t.providers & (1<<i)) {
                if (!source.empty()) source+=L" + ";
                source+=names[i];
            }
            c.text(source,RectF(left,track+10,right,track+10+row),12,true,.95f);
            std::wstring detail=t.seeds<0?L"Seeds unknown":std::to_wstring(t.seeds)+(t.seeds==1?L" seed":L" seeds");
            if (t.attempt>1) detail+=L"  ·  Attempt "+std::to_wstring(t.attempt);
            c.text(detail,RectF(left,track+10+row,right,track+10+2*row),12,true,.8f);
        }
        c.end();
    };
    // Keep prompts anchored as the transport fades or the pointer moves over them.
    auto prompts=[&] {
        if ((!skip && !countdown) || menu!=None || drag!=None || hit().id==Seek) return;
        c.begin(scale,1,w,h,false);
        float right=w-margin,cy=bar-38;
        if (streamCard && h<560) cy=std::max(cy,240.f);

        if (countdown) {
            auto panel=RectF(right-216,cy-22,right,cy+22);
            c.box(panel,22,.92f,0x15151a);
            c.border(panel,22,.28f);
            c.text(L"Next episode in "+std::to_wstring(data.prompt.countdown)+L"s",
                RectF(right-208,cy-19,right-46,cy+19),15);
            auto cancel=center(right-23,cy,34,34);
            hits.push_back({CancelNext,cancel});
            c.foreground=tint(CancelNext,hit().id==CancelNext);
            if (focus==CancelNext) c.border(cancel,17,1,2);
            c.icon(L'\uE8BB',right-23,cy,13);
            c.foreground=0xffffff;
            right-=228;
        }
        if (skip) {
            auto r=center(right-51,cy,102,38);
            hits.push_back({Skip,r});
            c.box(r,6,hit().id==Skip?.74f:.68f,0x080811);
            c.border(r,6,.4f);
            if (focus==Skip) c.border(r,6,1,2);
            c.text(std::string_view(data.prompt.kind)=="intro"?L"Skip Intro":L"Skip Outro",r,14);
            c.foreground=0xffffff;
        }
        c.end();
    };
    if (!visible) {
        drawStats();
        prompts();
        return;
    }
    int count=int(choices().size());
    float previewHeight=menu==SubSettings?86.f:menu==SyncMenu?114.f:menu==Hdr?std::min(91.f,h-302.f):0.f;
    bool upper=menu==Hdr || menu==Enhancement;
    bool detailed=menu==SubSettings || menu==Languages || menu==SyncMenu;
    float rowHeight=menu==Hdr?58.f:cinema?42.f:menu==Captions && h>=500?46.f:36.f;
    float inset=cinema?h*.16f:h<390?32.f:52.f;
    float limit=cinema?h*.70f:bar-inset-8;
    float header=cinema?52.f:43.f, padding=menu==Hdr?0.f:cinema?17.f:11.f;
    int rows=std::clamp(count,1,std::max(1,int((limit-header-padding-previewHeight)/rowHeight)));
    float right=w-margin,left=right-(cinema&&!detailed?300.f:menu==Speed?196.f:354.f);
    float panelHeight=header+padding+rows*rowHeight+previewHeight;
    float top=cinema?(upper?h*.12f:h-inset-panelHeight):bar-inset-panelHeight;
    float bottom=top+panelHeight;
    auto panel=RectF(left,top,right,bottom);
    bool glass=menu!=None && c.prepareGlass(panel,scale);
#ifdef DEKOY_UI_TEST
    if (menu!=None && !glass) throw std::runtime_error("Glass capture failed");
#endif
    c.begin(scale,opacity,w,h);
    std::wstring tooltip;
    float tipX=0,tipY=y-78;
    auto add=[&](Control id,Rect r,const wchar_t* name,int index=-1) {
        hits.push_back({id,r,index});
        bool hot=hit().id==id && (id!=Item||hit().index==index);
        if (focus==id) c.border(r,18,1,2);
        if (hot && name && menu==None && drag==None && GetTickCount64()-hoverStart>430) {
            tooltip=name;
            tipX=(r.left+r.right)/2;
            if (id==Play||id==Forward||id==Rewind) tipY=r.top-22;
        }
        return hot;
    };
    auto button=[&](Control id,float x,const wchar_t* name) {
        c.foreground=0xffffff;
        bool hot=add(id,center(x,y,42,42),name);
        c.foreground=tint(id,hot||menu==id);
    };
    const float closeX=w-margin-(mini?7:20),hy=mini?30:cinema?h*.04f+28:56;
    auto headerButton=[&](Control id,float x,float width,bool active=false) {
        c.foreground=0xffffff;
        c.foreground=tint(id,add(id,center(x,hy,width,42),nullptr)||active);
    };
    headerButton(Back,closeX,42);
    c.symbol(Icon::Close,closeX,hy,28);
    auto heading=data.series.empty()?(data.transfer.peers>=0?L"Smart stream":title):data.series;
    if (mini) {
        headerButton(Pip,closeX-44,42);
        c.icon(L'\uE8A7',closeX-44,hy,19);
        c.foreground=0xffffff;
        c.text(heading,RectF(margin,8,closeX-78,33),18,true);
        c.text(data.episode,RectF(margin,32,closeX-78,52),13,true,.94f);
    } else {
        headerButton(Stats,closeX-299,44,statistics);
        c.symbol(Icon::Stats,closeX-299,hy,23);
        add(Hdr,center(closeX-219,hy,84,42),nullptr);
        const auto indicator=hdrIndicator();
        c.foreground=indicator.ink;
        c.symbol(Icon::Sun,closeX-240,hy,23);
        c.text(indicator.label,center(closeX-202,hy,47,30),15);
        headerButton(Enhancement,closeX-110,116,menu==Enhancement);
        c.symbol(Icon::Sparkle,closeX-148,hy,23);
        c.text(L"Anime4K",center(closeX-91,hy,80,30),15);
        c.foreground=0xffffff;
        c.logo(margin,hy-19.5f);
        c.line(margin+61,hy-20,margin+61,hy+20,1,.38f);
        float tx=margin+84,end=closeX-330;
        if (data.episode.empty()) c.text(heading,RectF(tx,hy-22,end,hy+22),23,true);
        else {
            c.text(heading,RectF(tx,hy-30,end,hy+5),int(std::clamp(w*.0195f,19.f,36.f)),true);
            auto episode=data.episode;
            if (auto dot=episode.find(L" · ");dot!=episode.npos)
                episode.replace(dot,3,L"    ·     ");
            c.text(episode,RectF(tx,hy+6,end,hy+30),15,true,.92f);
        }
    }
    std::wstring notice=data.error.empty() && data.buffering?L"Buffering…":data.error;
    if (data.error.empty() && data.buffering && data.transfer.peers>=0)
        notice=data.transfer.peers?L"Buffering   ·   "+std::to_wstring(data.transfer.kib)+L" KiB/s":L"Reconnecting to peers…";
    if (notice.empty() && GetTickCount64()<messageUntil) notice=message;
    if (!notice.empty()) {
        auto r=center(showStats && !cinema ? std::max(mid,536.f) : mid,
                      showStats && data.transfer.peers>=0 && h<500 ? h-158 : h*.17f+20,350,42);
        c.box(r,21,.82f,0x17171b);
        c.text(notice,r,15);
    }

    timeline=RectF(margin,bar-13,w-margin,bar+13);
    bool seekable=data.duration>0;
    bool preview=seekable && (add(Seek,timeline,nullptr)||drag==Seek);
    double at=drag==Seek?fraction(mx,timeline)*data.duration:data.time;
    auto position=[&](double seconds) {
        return timeline.left+(timeline.right-timeline.left)*
            (seekable?float(std::clamp(seconds/data.duration,0.,1.)):0.f);
    };
    const float playhead=margin+6.5f+(position(at)-margin)*(w-2*margin-13)/(w-2*margin);
    const float bufferEnd=position(data.time+std::max(0.,data.cache));
    const float half=preview||focus==Seek?3.f:2.f;
    // Reveal chapters and buffer extent while seeking. Keep the resting track continuous.
    const UINT seekColor=preview?blue:highlight(0x56bfff);
    float from=timeline.left;
    auto segment=[&](float to) {
        c.box(RectF(from,bar-half,to,bar+half),1,.26f);
        if (preview && bufferEnd>from) c.box(RectF(from,bar-half,std::min(bufferEnd,to),bar+half),1,.31f);
        if (playhead>from) c.box(RectF(from,bar-half,std::min(playhead,to),bar+half),1,1,seekColor);
    };
    if (preview) for (double t:data.chapters) {
        float mark=position(t);
        if (mark-from<13 || timeline.right-mark<13) continue;
        segment(mark-2.5f);
        from=mark+2.5f;
    }
    segment(timeline.right);
    if (seekable) {
        float radius=preview?8.f:6.5f;
        c.box(center(playhead,bar,2*radius,2*radius),radius,1,seekColor);
    }
    if (preview) {
        auto r=center(std::clamp(mx,52.f,w-52),bar-31,90,33);
        c.box(r,11,.94f,0x202025);
        c.text(timestamp(fraction(mx,timeline)*data.duration),r,15);
    }

    if (menu==None || (cinema && left>mid+150)) {
        // Leave the diagnostic panels clear on short or narrow windows.
        float x=showStats && !cinema?std::max(mid,margin+465.f):mid;
        float cy=streamCard && h<560?std::min(bar-(h<390?41.f:54.f),std::max(h*.5f,260.f)):h*.5f;
        const float base=mini?28.f:streamCard && h<390?27.f:std::clamp(w*.031f,34.f,55.f);
        auto zoom=[&](Control id,bool hot) {
            return 1.f+.09f*hoverAmount(id,hot);
        };
        float r=base*zoom(Play,add(Play,center(x,cy,2*base,2*base),data.paused?L"Play":L"Pause"));
        for (int i=1;i<=10;++i) {
            float b=r+i*1.5f;
            c.box(center(x,cy+3,2*b,2*b),b,.035f,0x000000);
        }
        c.box(center(x,cy,2*r,2*r),r,1,data.accent);
        c.foreground=0x0b0b11;
        if (data.paused) c.symbol(Icon::Play,x,cy,.92f*r);
        else for (int side : {-1,1}) c.box(center(x+side*r*.173f,cy,r*.192f,r*.69f),2);
        for (int side : {-1,1}) {
            float sx=x+side*(base+20+std::clamp(.03f*w,24.f,60.f));
            Control jump=side<0?Rewind:Forward;
            c.foreground=0xffffff;
            bool hot=add(jump,center(sx,cy,48,48),((side<0?L"Back ":L"Skip ")+std::to_wstring(seekStep)+L" seconds").c_str());
            float factor=zoom(jump,hot);
            c.foreground=tint(jump,hot);
            c.symbol(Icon::Jump,sx,cy,34*factor,side>0);
            c.text(std::to_wstring(seekStep),center(sx,cy+1,22,18),int(13*factor));
        }
    }
    c.foreground=0xffffff;
    float firstX=margin+12;
    if (!mini) for (Control id:{Previous,Next}) {
        bool next=id==Next;
        float x=firstX+(next?48:0);
        if (available(id)) button(id,x,next?L"Next episode":L"Previous episode");
        else c.foreground=0x777784;
        c.symbol(Icon::Previous,x,y,24,next);
    }
    float muteX=firstX+(mini?0:cinema?112:106);
    button(Mute,muteX,data.muted?L"Unmute":L"Mute");
    c.symbol(data.muted?Icon::Muted:Icon::Speaker,muteX,y,24);
    c.foreground=0xffffff;
    volumeBar=RectF(muteX+(cinema?35:25),y-14,muteX+(cinema?35+.07f*w:compact?85:113),y+14);
    bool volumeHot=add(Volume,volumeBar,nullptr)||drag==Volume||focus==Volume;
    float level=data.muted?0:std::clamp(float(data.volume/100),0.f,1.f);
    float knob=volumeBar.left+5+level*(volumeBar.right-volumeBar.left-10);
    c.box(RectF(volumeBar.left,y-1.5f,volumeBar.right,y+1.5f),2,.3f);
    c.foreground=tint(Volume,volumeHot);
    if (level>0) c.box(RectF(volumeBar.left,y-1.5f,knob,y+1.5f),2);
    float radius=volumeHot?7.f:5.f;
    c.box(center(knob,y,2*radius,2*radius),radius);

    c.foreground=0xffffff;
    float fullX=w-margin-(cinema?20:12);
    float pipX=fullX-(cinema?58:51);
    float ccWidth=44,ccX=pipX-(cinema?58:51),audioX=ccX-(cinema?58:51),speedX=mini?fullX:audioX-58;
    float clockX=volumeBar.right+(cinema?33:compact?12:22);
    float clockWidth=at>=36000?76:at>=3600?66:at>=600?47:36;
    c.text(timestamp(at),RectF(clockX,y-16,clockX+clockWidth,y+16),15,true);
    if (seekable) c.text(L"/ "+timestamp(data.duration),RectF(clockX+clockWidth+1,y-16,speedX-30,y+16),15,true,.73f);
    if (!mini) {
        button(Audio,audioX,L"Audio tracks");
        c.symbol(Icon::Audio,audioX,y,24);
        c.foreground=0xffffff;
        bool selected=menu==Captions||menu==SubSettings||menu==Languages||menu==SyncMenu;
        c.foreground=tint(Captions,add(Captions,center(ccX,y,ccWidth,42),L"Subtitles   C")||selected);
        float iconX=ccX;
        c.border(center(iconX,y,21,16),4,1,1.7f);
        c.symbol(Icon::CC,iconX,y,24);
        c.foreground=0xffffff;
        auto rate=center(speedX,y,48,31);
        bool speedHot=add(Speed,center(speedX,y,52,42),L"Playback speed");
        c.foreground=tint(Speed,speedHot||menu==Speed);
        std::wstring speed=std::to_wstring(data.speed);
        speed.erase(speed.find_last_not_of(L'0')+1);
        if (speed.back()==L'.') speed.pop_back();
        c.text(speed+L"\u00d7",rate,14);
        button(Pip,pipX,pip?L"Return to player":L"Picture in Picture");
        c.border(center(pipX,y,24,17),3,1,1.7f);
        c.box(center(pipX+4,y+2,10,7),1,1,c.foreground);
    }
    c.foreground=0xffffff;
    button(Full,fullX,fullscreen?L"Exit fullscreen":L"Fullscreen");
    c.symbol(fullscreen?Icon::Restore:Icon::Expand,fullX,y,24);
    c.foreground=0xffffff;
    if (!tooltip.empty()) {
        auto r=center(std::clamp(tipX,90.f,w-90),tipY,tooltip.size()*7.5f+28,30);
        c.box(r,10,.94f,0x212126);
        c.text(tooltip,r,13);
    }
    if (menu!=None) {
        for (auto& rate:rates) rate.selected=std::abs(std::stod(rate.value)-data.speed)<.001;
        const auto& list=choices();
        cursor=std::clamp(cursor,0,std::max(0,count-1));
        first=std::clamp(first,std::max(0,cursor-rows+1),std::min(cursor,std::max(0,count-rows)));
        c.glass(panel,glass);
        if (menu==SubSettings) {
            using P=SubtitlePrefs;
            auto sample=wide(data.text);
            if (sample.empty()) sample=prefs.value[P::LanguageRow]==languageIndex("ar")
                ?L"معاينة الترجمة":L"Subtitle preview";
            auto area=RectF(left+10,bottom-previewHeight,right-10,bottom-10);
            c.box(area,8,.05f);
            c.text(prefs.value[P::Override]?L"Live preview":L"Preview · ASS uses original styles",
                   RectF(area.left,area.top,area.right,area.top+20),11,false,.78f);
            c.subtitle(sample,RectF(area.left+6,area.top+19,area.right-6,area.bottom-2),
                       prefs.label(P::Font),std::atoi(prefs.option(P::Size)),
                       std::strtoul(prefs.option(P::Color)+1,nullptr,16),
                       std::atof(prefs.option(P::Outline)),prefs.value[P::Background],
                       std::atoi(prefs.option(P::Position)));
        }
        if (menu==Enhancement) {
            std::wstring status=presets[anime4k::Automatic].selected ?
                std::wstring(L"Auto · ")+anime4k::names[enhancement.effective.load()] : L"Cycle   F5";
            c.text(status,RectF(right-140,top+(cinema?6:0),right-7,top+header),13,false,.7f);
        }
        if (menu==Hdr) {
            c.text(L"H",RectF(right-52,top+(cinema?6:0),right-10,top+header),13,false,.7f);
            const auto display=color.failed?L"HDR unavailable":color.display?L"Windows HDR on":L"SDR / HDR off";
            c.line(left+18,bottom-previewHeight,right-18,bottom-previewHeight,1,.2f);
            auto line=[&](int n,const wchar_t* name,const std::wstring& value){
                float y=bottom-previewHeight+4+n*24;
                c.text(name,RectF(left+20,y,left+110,y+24),13,true,.75f);
                c.text(value,RectF(left+119,y,right-19,y+24),13,false);
            };
            if (previewHeight>=80) {
                line(0,L"Source",color.input());
                line(1,L"Display",display);
                line(2,L"Output",color.output());
            } else line(0,L"Output",color.output());
        }
        if (menu==SyncMenu) {
            const auto& timing=data.timing;
            const auto area=RectF(left+10,bottom-previewHeight,right-10,bottom-10);
            c.box(area,8,.05f);
            auto metric=[&](int row,const wchar_t* label,const std::wstring& value,UINT color=0xffffff) {
                float line=area.top+6+row*23;
                c.text(label,RectF(left+23,line,left+131,line+23),13,true,.73f);
                c.text(value,RectF(left+137,line,right-16,line+23),13,false,1,false,color);
            };
            wchar_t offset[32];
            swprintf(offset,std::size(offset),L"%+.2f s",data.delay);
            metric(0,L"Status",wide(timing.state),data.autoDelay?0x95efcd:0xffffff);
            metric(1,L"Timing source",wide(timing.source));
            metric(2,L"Confidence",wide(timing.confidence));
            metric(3,L"Current delay",offset);
        }
        bool nested=menu==Languages||menu==SubSettings||menu==SyncMenu;
        if (nested) {
            c.foreground=tint(ParentMenu,add(ParentMenu,RectF(left,top,right,top+42),nullptr));
            c.icon(L'\uE76B',left+23,top+21,13);
        }
        c.text(menu==Hdr?L"Video output":menu==Enhancement?L"Anime4K":menu==Audio?L"Audio":menu==Captions?L"Subtitles":menu==Languages?L"Preferred language":
               menu==SubSettings?L"Subtitle settings":menu==SyncMenu?L"AutoSync":L"Playback speed",
               RectF(left+(nested?40:19),top+(cinema?6:0),right-10,top+header),19,true);
        c.foreground=0xffffff;
        for (int j=0;j<rows;++j) {
            int index=first+j;
            float cy=top+header+(j+.5f)*rowHeight, halfRow=rowHeight/2-1;
            Rect r=RectF(left+8,cy-halfRow,right-8,cy+halfRow);
            if (!count) { c.text(L"No tracks available",r,14); break; }
            bool over=add(Item,r,nullptr,index);
            const auto& item=list[index];
            const bool current=item.selected;
            const bool focused=cursor==index;
            const float separator=cy-rowHeight/2;
            c.line(left+19,separator,right-19,separator,1,
                   menu==Captions && item.value=="sync"?.22f:.09f);
            if (menu==Hdr) {
                const bool on=color.mode==hdr::Cinematic;
                c.text(item.label,RectF(left+19,r.top,right-106,r.bottom),16,true);
                c.text(on?L"On":L"Off",center(right-84,cy,38,24),14,false,on?1.f:.75f,false,on?blue:0xffffff);
                c.box(center(right-40,cy,42,23),11.5f,1,on?highlight(0x4ebaff):0x54545d);
                c.box(center(right-40+(on?9.5f:-9.5f),cy,17,17),8.5f);
                if (over) c.border(center(right-40,cy,42,23),11.5f,.45f);
                continue;
            }
            c.foreground=over || (focused && !current)?blue:0xffffff;
            if (menu==Enhancement)
                c.text(L"Ctrl + "+std::to_wstring(index),center(right-76,cy,72,24),13,false,.7f);

            // Keep the language prominent, with release and codec details below it.
            const bool track=menu==Captions && index<int(data.subs.size());
            auto split=track && rowHeight>=46?item.label.find(L" · "):std::wstring::npos;
            float labelEnd=right-(menu==Enhancement?118.f:46.f);
            if (split!=std::wstring::npos) {
                c.text(item.label.substr(0,split),RectF(left+19,cy-21,labelEnd,cy+2),15,true);
                c.text(item.label.substr(split+3),RectF(left+19,cy,labelEnd,cy+20),12,true,.7f);
            } else c.text(item.label,RectF(left+19,r.top,labelEnd,r.bottom),15,true);
            if (menu==Captions && list[index].value=="sync") {
                c.text(manualSync?L"Manual":prefs.label(SubtitlePrefs::AutoSync),RectF(right-159,r.top,right-44,r.bottom),14,false,.85f);
                c.icon(L'\uE76C',right-27,cy,13);
            } else if (menu==SubSettings && index==SubtitlePrefs::AutoSync) {
                c.text(manualSync?L"Manual":prefs.label(index),RectF(right-190,r.top,right-74,r.bottom),14,false,.85f);
                c.icon(L'\uE76C',right-26,cy,12);
            } else if (menu==SubSettings && index!=SubtitlePrefs::Reset) {
                c.text((index==SubtitlePrefs::Delay && data.autoDelay && !manualSync ? L"Auto " : L"")+prefs.label(index),RectF(right-190,r.top,right-74,r.bottom),14,false,.85f);
                if (index!=SubtitlePrefs::LanguageRow) c.icon(L'\uE76B',right-57,cy,12);
                c.icon(L'\uE76C',right-26,cy,12);
            } else if (menu==Captions && list[index].value=="settings") c.icon(L'\uE76C',right-27,cy,13);
            else if (menu==Captions && list[index].value=="file") c.text(L"L",center(right-27,cy,30,24),13,false,.65f);
            else if (current) c.icon(L'\uE73E',right-28,cy,15,blue);
            c.foreground=0xffffff;
        }
        if (count>rows) c.box(RectF(right-6,top+header+rowHeight*rows*first/count,
            right-3,top+header+rowHeight*rows*(first+rows)/count),2,.32f);
    }
    c.end();
    drawStats();
    prompts();
}
} // namespace ui
