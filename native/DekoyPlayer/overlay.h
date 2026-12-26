#pragma once
#include "canvas.h"
#include "anime4k.h"
#include "controls.h"

namespace ui {
enum Control { None, Back, Stats, Mute, Volume, Rewind, Play, Forward, Enhancement, Audio, Captions, Speed, SubSettings, SyncMenu, Languages, ParentMenu, Full, Previous, Next, Skip, CancelNext, Seek, Item };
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
    Control menu = None, drag = None, focus = None;
    int cursor = 0, first = 0;
    float mx = -1, my = -1, scale = 1;
    Rect timeline{}, volumeBar{};
    Snapshot data;
    bool manualSync=false;
    ULONGLONG activity = GetTickCount64(), hoverStart = activity;
    bool visible = true, raised = false;
    float opacity = 1;

    Hit hit() const {
        for (auto it=hits.rbegin();it!=hits.rend();++it) {
            auto r=it->area;
            if (it->id==Item && menu==None) continue;
            if (mx>=r.left && mx<r.right && my>=r.top && my<r.bottom) return *it;
        }
        return {None,{}};
    }
    const std::vector<Choice>& choices() const {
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
    void updateCaptions() {
        captions=data.subs;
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
        if (menu==SyncMenu) { open(SubSettings); cursor=SubtitlePrefs::AutoSync; }
        else if (menu==Languages) open(SubSettings);
        else if (menu==SubSettings) open(Captions);
        else menu=None;
    }
    void choose(int index,int direction=1) {
        if (index<0 || index>=int(choices().size())) return;
        if (menu==Enhancement) {
            enhancement.requested=static_cast<anime4k::Preset>(index);
            menu=None;
            return;
        }
        if (menu==Captions) {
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
            if (index==SubtitlePrefs::AutoSync) return open(SyncMenu);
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
        case Rewind: seek(data.time-10); break;
        case Forward: seek(data.time+10); break;
        case Full: PostMessageW(hwnd,WM_APP+4,!fullscreen,0); break;
        case Enhancement: case Audio: case Captions: case Speed: open(id); break;
        default: break;
        }
    }
    void adjustVolume(double v) {
        if (data.muted && v>0) mailbox.enqueue("mute","no");
        change("volume",std::clamp(v,0.,100.));
    }

public:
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
    Overlay() {
        for (auto name:anime4k::names) presets.push_back({name,""});
        for (const auto& row:SubtitlePrefs::settings) settings.push_back({row.label,""});
        for (const auto& lang:languages) languageList.push_back({lang.name,""});
        for (auto s : {"0.5","0.75","1","1.25","1.5","1.75","2"})
            rates.push_back({wide(s)+L"×",s,false});
    }
#ifdef DEKOY_UI_TEST
    bool syncItem(int index,POINT& pt) const {
        if (menu!=SyncMenu) return false;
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
        float next=std::clamp((3000.f-float(elapsed))/240.f,0.f,1.f);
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
            constexpr Control order[]={Back,Stats,Skip,CancelNext,Previous,Next,Seek,Mute,Volume,Rewind,Play,Forward,Enhancement,Audio,Captions,Speed,Full};
            constexpr int n=int(std::size(order));
            int index=int(std::find(order,order+n,focus)-order);
            bool reverse=GetKeyState(VK_SHIFT)<0;
            do {
                index=index==n?(reverse?n-1:0):(index+n+(reverse?-1:1))%n;
                focus=order[index];
            } while (!available(focus));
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
        auto target=hit();
        if (target.id!=old.id) hoverStart=activity;
        SetCursor(LoadCursorW(nullptr,target.id!=None?IDC_HAND:IDC_ARROW));
        if (msg==WM_LBUTTONDBLCLK) {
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
                else if (target.id==Enhancement||target.id==Audio||target.id==Speed||target.id==Captions) open(target.id);
                else menu=None;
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
    const bool skip=available(Skip), countdown=available(CancelNext);
    hits.clear();
    const bool showStats=statistics && available(Stats) && menu==None;
    if (!visible && !skip && !countdown && !showStats) return;
    scale=std::min({pixelsX/760.f,pixelsY/350.f,
        std::clamp(std::min(pixelsX/960.f,pixelsY/520.f),.85f,1.85f)});
    float w=pixelsX/scale,h=pixelsY/scale;
    float y=h-48,bar=h-109,mid=w/2;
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
        auto panel=RectF(29,74,345,218);
        c.box(panel,17,.88f,0x10141e);
        c.border(panel,17,.2f);
        c.text(L"Anime4K",RectF(45,80,145,105),15,true);
        c.text(mode,RectF(154,80,334,105),14,false,.93f);
        c.line(45,108,329,108,1,.16f);
        c.text(source+L"  →  "+size(pixelsX,pixelsY),RectF(45,111,332,131),13,true);
        c.text(L"FPS   "+fps+L" source  /  "+shown+L" presented",RectF(45,131,332,151),13,true,.9f);
        c.text(L"GPU   "+gpu+L"      Dropped   "+(v.drops<0?missing:std::to_wstring(v.drops)),
               RectF(45,151,332,171),13,true,.9f);
        c.text((codec.empty()?missing:codec)+L"  ·  "+(decoder.empty()?missing:decoder),
               RectF(45,171,332,191),13,true,.9f);
        c.text(L"A/V sync   "+(running && std::isfinite(v.syncMs)?number(v.syncMs)+L" ms":missing),
               RectF(45,191,332,211),13,true,.9f);
        if (t.peers<0 || (h<375 && (skip || countdown))) { c.end(); return; }
        const auto speed=std::to_wstring(t.kib)+L" KiB/s";
        const auto peers=std::to_wstring(t.peers)+(t.peers==1?L" peer":L" peers");
        const auto cache=data.cache>=0?std::to_wstring(int(data.cache))+L"s buffered":L"";
        const auto quality=data.height>0?std::to_wstring(data.height)+L"p":L"";
        const auto group=wide(t.group);
        // Keep the prompt lane clear before the timeline on compact players.
        const float x=h>=500?29:357, top=h>=500?228:74;
        auto box=RectF(x,top,x+300,top+(t.providers?130:100));
        c.box(box,17,.88f,0x10141e);
        c.border(box,17,.18f);
        c.text(group.empty()?L"Smart stream":group,RectF(x+17,top+9,x+218,top+34),16,true);
        c.text(quality,RectF(x+218,top+9,x+291,top+34),14,false,.85f);
        c.text(peers+L"   ·   "+speed,RectF(x+17,top+34,x+284,top+58),14,true,.9f);
        c.text(std::to_wstring(t.percent)+L"% downloaded"+(cache.empty()?L"":L"   ·   "+cache),
               RectF(x+17,top+58,x+284,top+81),13,true,.78f);
        c.box(RectF(x+17,top+85,x+283,top+88),1.5f,.25f);
        if (t.percent) c.box(RectF(x+17,top+85,x+17+2.66f*t.percent,top+88),1.5f);
        if (t.providers) {
            // Separate the indexers from the swarm counters, even on compact windows.
            std::wstring source;
            const wchar_t* names[]={L"TsukiHime",L"AnimeTosho",L"Nyaa",L"nekoBT"};
            for (int i=0;i<4;i++) if (t.providers & (1<<i)) {
                if (!source.empty()) source+=L" + ";
                source+=names[i];
            }
            c.text(source,RectF(x+17,top+91,x+291,top+109),12,true,.95f);
            std::wstring detail=t.seeds<0?L"Seeds unknown":std::to_wstring(t.seeds)+(t.seeds==1?L" seed":L" seeds");
            if (t.attempt>1) detail+=L"  ·  Attempt "+std::to_wstring(t.attempt);
            c.text(detail,RectF(x+17,top+108,x+288,top+126),12,true,.8f);
        }
        c.end();
    };
    // Keep prompts anchored as the transport fades or the pointer moves over them.
    auto prompts=[&] {
        if ((!skip && !countdown) || menu!=None || drag!=None) return;
        c.begin(scale,1,w,h,false);
        float right=w-34,cy=h-181;
        if (showStats && h>=375 && h<500 && data.transfer.peers>=0) cy=std::max(cy,228.f);

        if (countdown) {
            auto panel=RectF(right-216,cy-22,right,cy+22);
            c.box(panel,22,.92f,0x15151a);
            c.border(panel,22,.28f);
            c.text(L"Next episode in "+std::to_wstring(data.prompt.countdown)+L"s",
                RectF(right-208,cy-19,right-46,cy+19),15);
            auto cancel=center(right-23,cy,34,34);
            hits.push_back({CancelNext,cancel});
            c.box(cancel,17,hit().id==CancelNext?.35f:.15f);
            if (focus==CancelNext) c.border(cancel,17,1,2);
            c.icon(L'\uE8BB',right-23,cy,13);
            right-=228;
        }
        if (skip) {
            auto r=RectF(right-148,cy-22,right,cy+22);
            hits.push_back({Skip,r});
            c.box(r,22,hit().id==Skip?1.f:.94f);
            if (focus==Skip) c.border(center(right-74,cy,156,52),26,1,2);
            c.icon(L'\uE893',right-122,cy,16,0x111115);
            c.text(std::string_view(data.prompt.kind)=="intro"?L"Skip Intro":L"Skip Outro",
                RectF(right-108,cy-20,right-10,cy+20),16,false,1,false,0x111115);
        }
        c.end();
    };
    if (!visible) {
        drawStats();
        prompts();
        return;
    }
    int count=int(choices().size());
    float previewHeight=menu==SubSettings?86.f:menu==SyncMenu?114.f:0.f;
    int rows=std::clamp(count,1,std::max(1,int((bar-100-previewHeight)/36)));
    float right=w-31,left=right-(menu==Speed?196:(menu==SubSettings||menu==SyncMenu)?354:290),bottom=bar-22,top=bottom-54-rows*36-previewHeight;
    auto panel=RectF(left,top,right,bottom);
    bool glass=menu!=None && c.prepareGlass(panel,scale);
#ifdef DEKOY_UI_TEST
    if (menu!=None && !glass) throw std::runtime_error("Glass capture failed");
#endif
    c.begin(scale,opacity,w,h);
    std::wstring tooltip;
    float tipX=0;
    auto add=[&](Control id,Rect r,const wchar_t* name,int index=-1) {
        hits.push_back({id,r,index});
        bool hot=hit().id==id && (id!=Item||hit().index==index);
        if (focus==id) c.border(r,18,1,2);
        if (hot && name && menu==None && drag==None && GetTickCount64()-hoverStart>430) {
            tooltip=name;
            tipX=(r.left+r.right)/2;
        }
        return hot;
    };
    auto button=[&](Control id,float x,const wchar_t* name,wchar_t glyph=0) {
        auto r=center(x,y,id==Speed?58:42,42);
        bool hot=add(id,r,name);
        if (hot||menu==id) c.box(r,21,.21f);
        if (glyph) c.icon(glyph,x,y,21);
    };
    Rect close=center(48,42,38,38);
    c.box(close,19,add(Back,close,nullptr)?.36f:.16f);
    c.icon(L'\uE8BB',48,42,15);
    float edge=w-29;
    if (available(Stats)) {
        Rect r=RectF(edge-104,23,edge,61);
        c.box(r,19,add(Stats,r,nullptr)||statistics?.39f:.16f);
        c.icon(L'\uE9D9',edge-82,42,15);
        c.text(L"Stats  D",RectF(edge-67,23,edge-9,61),13);
        edge-=114;
    }
    for (Control id : {Next,Previous}) {
        if (!available(id)) continue;
        bool next=id==Next;
        Rect r=RectF(edge-148,23,edge,61);
        c.box(r,19,add(id,r,nullptr)?.36f:.16f);
        c.icon(next?L'\uE893':L'\uE892',edge-128,42,14);
        c.text(next?L"Next episode":L"Previous episode",RectF(edge-114,23,edge-5,61),13);
        edge-=158;
    }
    c.text(data.transfer.peers>=0?L"Smart stream":title,RectF(81,20,edge-9,64),19,true);
    std::wstring notice=data.error.empty() && data.buffering?L"Buffering…":data.error;
    if (data.error.empty() && data.buffering && data.transfer.peers>=0)
        notice=data.transfer.peers?L"Buffering   ·   "+std::to_wstring(data.transfer.kib)+L" KiB/s":L"Reconnecting to peers…";
    if (notice.empty() && GetTickCount64()<messageUntil) notice=message;
    if (!notice.empty()) {
        auto r=center(showStats ? std::max(mid,536.f) : mid,
                      showStats && data.transfer.peers>=0 && h<500 ? h-158 : h*.42f,350,42);
        c.box(r,21,.82f,0x17171b);
        c.text(notice,r,15);
    }
    timeline=RectF(34,bar-12,w-34,bar+12);
    bool seekable=data.duration>0;
    bool preview=seekable && (add(Seek,timeline,nullptr)||drag==Seek);
    auto slider=[&](Rect area,float level,bool highlight) {
        float cy=(area.top+area.bottom)/2,thick=highlight?7:5;
        float pos=area.left+std::clamp(level,0.f,1.f)*(area.right-area.left);
        c.box(RectF(area.left,cy-thick/2,area.right,cy+thick/2),thick/2,.34f);
        if (pos>area.left) c.box(RectF(area.left,cy-thick/2,pos,cy+thick/2),thick/2);
        if (highlight) c.box(center(pos,cy,14,14),7);
    };
    double at=drag==Seek?fraction(mx,timeline)*data.duration:data.time;
    slider(timeline,seekable?float(at/data.duration):0,preview||focus==Seek);
    c.text(timestamp(at),RectF(34,bar+7,150,bar+33),14,true,.93f);
    if (seekable) {
        auto left=L"−"+timestamp(data.duration-at);
        float tw=left.size()*8.f;
        c.text(left,RectF(w-36-tw,bar+7,w-32,bar+33),14,false,.93f);
    }
    if (preview) {
        auto r=center(std::clamp(mx,52.f,w-52),bar-31,82,33);
        c.box(r,11,.94f,0x202025);
        c.text(timestamp(fraction(mx,timeline)*data.duration),r,15);
    }
    button(Mute,48,data.muted?L"Unmute":L"Mute",data.muted?L'\uE74F':L'\uE767');
    volumeBar=RectF(78,y-14,181,y+14);
    bool volumeHot=add(Volume,volumeBar,nullptr)||drag==Volume;
    slider(volumeBar,data.muted?0:float(data.volume/100),volumeHot||focus==Volume);

    auto play=center(mid,y,56,56);
    bool hot=add(Play,play,data.paused?L"Play":L"Pause");
    if (hot) c.box(center(mid,y,64,64),32,.25f);
    c.box(play,28);
    c.icon(data.paused?L'\uE768':L'\uE769',mid+(data.paused?2:0),y,23,0x141418);
    for (int side : {-1,1}) {
        float x=mid+side*71;
        button(side<0?Rewind:Forward,x,side<0?L"Back 10 seconds":L"Skip 10 seconds");
        c.border(center(x,y+1,24,24),12,.98f,1.9f);
        c.line(x+side*3,y-11,x-side*2,y-15);
        c.line(x+side*3,y-11,x-side*2,y-7);
        c.text(L"10",center(x,y+1,20,17),11);
    }
    button(Enhancement,w-257,L"Anime4K settings   G",L'\uE713');
    if (enhancement.effective!=anime4k::Off) c.box(center(w-257,y+17,4,4),2);
    button(Audio,w-207,L"Audio tracks");
    for (int i=-2;i<=2;++i) c.box(center(w-207+i*5,y,2.8f,i==0?22:i%2?14:8),1.4f);
    button(Captions,w-157,L"Subtitles");
    c.border(center(w-157,y,25,18),4,1,1.7f);
    c.text(L"CC",center(w-157,y,23,18),12);
    button(Speed,w-100,L"Playback speed");
    std::wstring speed=std::to_wstring(data.speed);
    speed.erase(speed.find_last_not_of(L'0')+1);
    if (speed.back()==L'.') speed.pop_back();
    c.text(speed+L"×",center(w-100,y,56,28),16);
    button(Full,w-43,fullscreen?L"Exit fullscreen":L"Fullscreen",fullscreen?L'\uE73F':L'\uE740');
    if (!tooltip.empty()) {
        auto r=center(std::clamp(tipX,90.f,w-90),y-47,tooltip.size()*7.5f+28,30);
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
            c.box(area,12,.13f,0xa5bcdf);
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
            c.text(status,RectF(right-156,top,right-9,top+42),13,false,.82f);
        }
        if (menu==SyncMenu) {
            const auto& timing=data.timing;
            const auto area=RectF(left+10,bottom-previewHeight,right-10,bottom-10);
            c.box(area,12,.13f,0xa5bcdf);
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
            add(ParentMenu,RectF(left,top,right,top+42),nullptr);
            c.icon(L'\uE76B',left+23,top+21,13);
        }
        c.text(menu==Enhancement?L"Anime4K":menu==Audio?L"Audio":menu==Captions?L"Subtitles":menu==Languages?L"Preferred language":
               menu==SubSettings?L"Subtitle settings":menu==SyncMenu?L"AutoSync":L"Playback speed",
               RectF(left+(nested?40:19),top,right-10,top+42),15,true,.75f);
        for (int j=0;j<rows;++j) {
            int index=first+j;
            float cy=top+61+j*36;
            Rect r=RectF(left+8,cy-17,right-8,cy+17);
            if (!count) { c.text(L"No tracks available",r,14); break; }
            bool over=add(Item,r,nullptr,index);
            if (over||cursor==index) c.box(r,10,over?.23f:.13f);
            if (menu==Enhancement) {
                if (cursor==index && mx<0) c.border(r,10,.75f);
                auto cap=center(right-76,cy,61,23);
                c.box(cap,7,.09f);
                c.text(L"Ctrl + "+std::to_wstring(index),cap,12,false,.86f);
            }
            c.text(list[index].label,RectF(left+19,r.top,right-46,r.bottom),15,true);
            if (menu==SubSettings && index==SubtitlePrefs::AutoSync) {
                c.text(manualSync?L"Manual":prefs.label(index),RectF(right-190,r.top,right-74,r.bottom),14,false,.85f);
                c.icon(L'\uE76C',right-26,cy,12);
            } else if (menu==SubSettings && index!=SubtitlePrefs::Reset) {
                c.text((index==SubtitlePrefs::Delay && data.autoDelay && !manualSync ? L"Auto " : L"")+prefs.label(index),RectF(right-190,r.top,right-74,r.bottom),14,false,.85f);
                if (index!=SubtitlePrefs::LanguageRow) c.icon(L'\uE76B',right-57,cy,12);
                c.icon(L'\uE76C',right-26,cy,12);
            } else if (menu==Captions && list[index].value=="settings") c.icon(L'\uE76C',right-27,cy,13);
            else if (menu==Captions && list[index].value=="file") c.text(L"L",center(right-27,cy,30,24),13,false,.65f);
            else if (list[index].selected) c.icon(L'\uE73E',right-28,cy,15);
        }
        if (count>rows) c.box(RectF(right-6,top+43+36.f*rows*first/count,
            right-3,top+43+36.f*rows*(first+rows)/count),2,.5f);
    }
    c.end();
    drawStats();
    prompts();
}
} // namespace ui
