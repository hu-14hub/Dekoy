#pragma once
#include "canvas.h"
#include "controls.h"

namespace ui {
enum Control { None, Back, Mute, Volume, Rewind, Play, Forward, Audio, Captions, Speed, Full, Previous, Next, Skip, CancelNext, Seek, Item };
struct Hit { Control id; Rect area; int index = -1; };

class Overlay {
    std::vector<Hit> hits;
    std::vector<Choice> rates;
    Control menu = None, drag = None, focus = None;
    int cursor = 0, first = 0;
    float mx = -1, my = -1, scale = 1;
    Rect timeline{}, volumeBar{};
    Snapshot data;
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
        if (menu==Audio) return data.audio;
        if (menu==Captions) return data.subs;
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
    void open(Control id) {
        menu=menu==id?None:id;
        cursor=first=0;
        if (menu!=None) {
            const auto& list=choices();
            for (size_t n=0;n<list.size();++n) if (list[n].selected) cursor=int(n);
        }
    }
    void choose(int index) {
        if (index<0 || index>=int(choices().size())) return;
        mailbox.enqueue(menu==Speed?"speed":menu==Audio?"aid":"sid",choices()[index].value);
        menu=None;
    }
    void activate(HWND hwnd,Control id) {
        switch(id) {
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
        case Audio: case Captions: case Speed: open(id); break;
        default: break;
        }
    }
    void adjustVolume(double v) {
        if (data.muted && v>0) mailbox.enqueue("mute","no");
        change("volume",std::clamp(v,0.,100.));
    }

public:
    Mailbox mailbox;
    std::atomic<int>* navigation=nullptr;
    std::atomic<bool>* canceled=nullptr;
    const char* destination=nullptr;
    bool available(Control id) const {
        if (id==Skip) return data.prompt.target>data.time;
        if (id==CancelNext) return canceled && !*canceled && data.prompt.countdown>0;
        if (id!=Previous && id!=Next) return true;
        return navigation && (navigation->load() & (id==Previous?1:2));
    }
    std::wstring title;
    bool fullscreen=false;
    Overlay() {
        for (auto s : {"0.5","0.75","1","1.25","1.5","1.75","2"})
            rates.push_back({wide(s)+L"×",s,false});
    }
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
        if (menu!=None) {
            int count=int(choices().size());
            if (code==VK_ESCAPE) menu=None;
            else if (code==VK_RETURN||code==VK_SPACE) choose(cursor);
            else if (code==VK_UP||code==VK_DOWN)
                cursor=std::clamp(cursor+(code==VK_UP?-1:1),0,std::max(count-1,0));
            else if (code==VK_HOME||code==VK_END) cursor=code==VK_HOME?0:std::max(0,count-1);
            else return false;
        } else if (code==VK_TAB) {
            constexpr Control order[]={Back,Skip,CancelNext,Previous,Next,Seek,Mute,Volume,Rewind,Play,Forward,Audio,Captions,Speed,Full};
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
                if (target.id==Item) choose(target.index);
                else if (target.id==Audio||target.id==Speed||target.id==Captions) open(target.id);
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
    data=mailbox.snapshot();
    if (!available(focus)) focus=None;
    tick();
    // Move text subtitles above the transport while controls are showing.
    bool lift=visible && !data.subs.empty() && !data.subs.front().selected;
    if (lift!=raised) {
        mailbox.enqueue("sub-pos",lift?"70":"100");
        raised=lift;
    }
    const bool skip=available(Skip), countdown=available(CancelNext);
    hits.clear();
    if (!visible && !skip && !countdown) return;
    scale=std::min({pixelsX/720.f,pixelsY/350.f,
        std::clamp(std::min(pixelsX/960.f,pixelsY/520.f),.85f,1.85f)});
    float w=pixelsX/scale,h=pixelsY/scale;
    float y=h-48,bar=h-109,mid=w/2;
    // Keep prompts anchored as the transport fades or the pointer moves over them.
    auto prompts=[&] {
        if ((!skip && !countdown) || menu!=None || drag!=None) return;
        c.begin(scale,1,w,h,false);
        float right=w-34,cy=h-181;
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
        prompts();
        return;
    }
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
    for (Control id : {Next,Previous}) {
        if (!available(id)) continue;
        bool next=id==Next;
        Rect r=RectF(edge-148,23,edge,61);
        c.box(r,19,add(id,r,nullptr)?.36f:.16f);
        c.icon(next?L'\uE893':L'\uE892',edge-128,42,14);
        c.text(next?L"Next episode":L"Previous episode",RectF(edge-114,23,edge-5,61),13);
        edge-=158;
    }
    c.text(title,RectF(81,20,edge-9,64),19,true);
    std::wstring notice=data.error.empty() && data.buffering?L"Buffering…":data.error;
    if (!notice.empty()) {
        auto r=center(mid,h*.42f,248,42);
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
        int count=int(list.size());
        cursor=std::clamp(cursor,0,std::max(0,count-1));
        int rows=std::clamp(count,1,std::max(1,int((bar-100)/36)));
        first=std::clamp(first,std::max(0,cursor-rows+1),std::min(cursor,std::max(0,count-rows)));
        float right=w-31,left=right-(menu==Speed?196:290),bottom=bar-22,top=bottom-54-rows*36;
        auto panel=RectF(left,top,right,bottom);
        c.box(panel,19,.96f,0x1b1c21);
        c.border(panel,19,.19f);
        c.text(menu==Audio?L"Audio":menu==Captions?L"Subtitles":L"Playback speed",
               RectF(left+19,top,right-10,top+42),15,true,.75f);
        for (int j=0;j<rows;++j) {
            int index=first+j;
            float cy=top+61+j*36;
            Rect r=RectF(left+8,cy-17,right-8,cy+17);
            if (!count) { c.text(L"No tracks available",r,14); break; }
            bool over=add(Item,r,nullptr,index);
            if (over||cursor==index) c.box(r,10,over?.23f:.13f);
            c.text(list[index].label,RectF(left+19,r.top,right-46,r.bottom),15,true);
            if (list[index].selected) c.icon(L'\uE73E',right-28,cy,15);
        }
        if (count>rows) c.box(RectF(right-6,top+43+36.f*rows*first/count,
            right-3,top+43+36.f*rows*(first+rows)/count),2,.5f);
    }
    c.end();
    prompts();
}
} // namespace ui
