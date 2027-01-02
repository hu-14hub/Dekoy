// Exercise the real renderer, input handlers and mpv client in a hidden window.
#define DEKOY_UI_TEST
#include "main.cpp"
#include <shlobj.h>

namespace {
std::filesystem::path folder;
int step=0;
ULONGLONG deadline=0;
bool failed=false;
void drive(HWND hwnd) {
    auto& window=*reinterpret_cast<Window*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
    auto& overlay=window.overlay;
    auto s=overlay.mailbox.snapshot();
    auto key=[&](int k) { PostMessageW(hwnd,WM_KEYDOWN,k,0); };
    auto click=[&](int x,int y) {
        PostMessageW(hwnd,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(x,y));
        PostMessageW(hwnd,WM_LBUTTONUP,0,MAKELPARAM(x,y));
    };
    if (GetTickCount64()>deadline || !s.error.empty()) {
        std::fprintf(stderr,"Failed UI step %d, time %.2f, volume %.1f, speed %.2f, tracks %zu/%zu\n",
                     step,s.time,s.volume,s.speed,s.audio.size(),s.subs.size());
        std::fprintf(stderr,"Sub text=%s style=%s size=%.1f delay=%.1f\n",s.text.c_str(),s.style.c_str(),s.size,s.delay);
        std::fprintf(stderr,"stats=%d fps=%.1f gpu=%.3f pip=%d paused=%d\n",overlay.statistics,overlay.timing.fps,overlay.timing.gpuMs,overlay.pip,s.paused);
        failed=true;
        window.done=true;
        return;
    }
    switch (step) {
    case 0:
        if (s.captionLanguage!=L"Arabic" || s.chapters!=std::vector<double>{5,24,28}) return;
        if (s.series!=L"Test series" || s.episode!=L"S1 E3") return;
        if (s.duration<29 || s.time<.4 || s.audio.size()!=2 || s.subs.size()!=3 || !s.subs[2].selected || s.text!="مرحبا") return;
        if (s.transfer.peers!=3 || s.transfer.kib!=768 || s.transfer.percent!=42 ||
            s.transfer.group!="Test group" || s.height<=0) return;
        key('D');
        click(480,270);
        break;
    case 1:
        if (!overlay.statistics || !s.paused || std::string_view(s.prompt.kind)!="intro") return;
        if (s.stats.width<=0 || s.stats.height!=s.height || s.stats.fps<=0 || s.stats.drops<0 ||
            s.stats.codec.empty() || s.stats.decoder.empty() || !overlay.mailbox.statsEnabled) return;
        click(603,56);
        click(870,424);
        break;
    case 2:
        if (overlay.statistics || std::abs(s.time-5)>.2 || s.prompt.target) return;
        overlay.mailbox.enqueue("time-pos","25.5");
        break;
    case 3:
        if (std::string_view(s.prompt.kind)!="outro" || s.prompt.countdown!=5) return;
        key('I');
        break;
    case 4:
        if (std::abs(s.time-28)>.2 || s.prompt.target || !s.prompt.countdown) return;
        click(899,424);
        break;
    case 5:
        if (!window.bridge.cues.canceled || s.prompt.countdown) return;
        overlay.mailbox.enqueue("time-pos","1");
        break;
    case 6:
        if (s.time>2 || !s.paused) return;
        click(576,270);
        break;
    case 7:
        if (s.time<10) return;
        click(384,270);
        break;
    case 8:
        if (s.time>4) return;
        PostMessageW(hwnd,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(110,462));
        PostMessageW(hwnd,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(480,462));
        PostMessageW(hwnd,WM_LBUTTONUP,0,MAKELPARAM(480,462));
        break;
    case 9:
        if (std::abs(s.time-s.duration*.5)>1) return;
        click(225,497);
        break;
    case 10:
        if (s.volume<47 || s.volume>53 || s.muted) return;
        click(156,497);
        break;
    case 11:
        if (!s.muted) return;
        click(757,497);
        break;
    case 12: key(VK_END); key(VK_RETURN); break;
    case 13:
        if (!s.audio[1].selected) return;
        click(808,497);
        break;
    case 14: key(VK_HOME); key(VK_DOWN); key(VK_RETURN); break;
    case 15:
        if (s.captionLanguage!=L"English" || !s.subs[1].selected) return;
        key('C'); key(VK_HOME); key(VK_RETURN);
        break;
    case 16:
        if (s.captionLanguage!=L"Off" || !s.subs.front().selected) return;
        {
            // Simulate an Explorer drop, exercising the real Unicode Win32 file handler.
            std::wstring path=(folder/L"字幕 en.srt").wstring();
            auto handle=GlobalAlloc(GHND,sizeof(DROPFILES)+(path.size()+2)*sizeof(wchar_t));
            auto* drop=static_cast<DROPFILES*>(GlobalLock(handle));
            drop->pFiles=sizeof(DROPFILES);
            drop->fWide=TRUE;
            std::copy(path.begin(),path.end(),reinterpret_cast<wchar_t*>(drop+1));
            GlobalUnlock(handle);
            SendMessageW(hwnd,WM_DROPFILES,reinterpret_cast<WPARAM>(handle),0);
        }
        break;
    case 17:
        if (s.text!="External SRT") return;
        overlay.loadSub(folder/L"字幕 en.srt");
        break;
    case 18:
        if (s.subs.size()!=4 || !s.subs.back().selected) return;
        overlay.loadSub(folder/L"caption.vtt");
        break;
    case 19:
        if (s.text!="External VTT") return;
        overlay.loadSub(folder/L"styled.ssa");
        break;
    case 20:
        if (s.text!="External SSA") return;
        overlay.loadSub(folder/L"styled.ass");
        break;
    case 21:
        if (s.text!="External ASS" || s.style!="no") return;
        key(VK_OEM_6); key(VK_OEM_6);
        break;
    case 22:
        if (std::abs(s.delay-.2)>.001) return;
        key(VK_OEM_4);
        break;
    case 23:
        if (std::abs(s.delay-.1)>.001) return;
        key(VK_BACK);
        key('C'); key(VK_END); key(VK_RETURN);
        break;
    case 24:
        if (std::abs(s.delay)>.001) return;
        key(VK_DOWN); key(VK_LEFT);
        break;
    case 25:
        if (std::abs(s.delay+.1)>.001) return;
        key(VK_DOWN); // Skip AutoSync on the way to appearance.
        for (int n=0;n<6;++n) { key(VK_DOWN); key(VK_RIGHT); }
        break;
    case 26: {
        if (s.style!="strip" || s.size<45 || s.font!="Arial") return;
        ui::SubtitlePrefs check;
        check.load(overlay.prefs.ini);
        if (check.value[ui::SubtitlePrefs::Delay]!=0 || !check.value[ui::SubtitlePrefs::Override] || !check.value[ui::SubtitlePrefs::Size]) return;
        key(VK_HOME); key(VK_RETURN); key(VK_HOME); key(VK_DOWN); key(VK_RETURN);
        break;
    }
    case 27:
        if (!s.subs[1].selected || s.text!="English subtitles") return;
        key(VK_END); key(VK_RETURN);
        break;
    case 28:
        if (s.size!=38 || s.style!="no" || s.delay!=0) return;
        key(VK_ESCAPE); key(VK_HOME); key(VK_RETURN);
        break;
    case 29:
        if (!s.subs.front().selected) return;
        click(699,497);
        break;
    case 30: key(VK_DOWN); key(VK_RETURN); break;
    case 31:
        if (s.speed!=1.25) return;
        click(797,56);
        break;
    case 32:
        if (!overlay.showPresets()) return;
        click(735,273); // Balanced
        break;
    case 33:
        if (overlay.showPresets() || !overlay.selectedPreset(anime4k::Balanced)) return;
        key('G'); key(VK_END); key(VK_UP); key(VK_RETURN);
        break;
    case 34:
        if (!overlay.selectedPreset(anime4k::Ultra)) return;
        key('G'); key(VK_HOME); key(VK_DOWN); key(VK_SPACE);
        break;
    case 35:
        if (!overlay.selectedPreset(anime4k::Performance)) return;
        key('G'); key(VK_F5);
        break;
    case 36:
        if (!overlay.showPresets() || !overlay.selectedPreset(anime4k::Balanced)) return;
        key(VK_DOWN); key(VK_RETURN);
        break;
    case 37:
        if (!overlay.selectedPreset(anime4k::Quality)) return;
        key('G'); key(VK_ESCAPE);
        break;
    case 38: case 39: case 40: case 41: case 42: case 43: {
        if (overlay.showPresets() || !s.paused || s.speed!=1.25) return;
        if (step>38 && !overlay.selectedPreset(step-39)) return;
        // Override only this test thread's keyboard state, never global input.
        BYTE keys[256]{};
        if (!GetKeyboardState(keys)) throw std::runtime_error("Keyboard read failed");
        auto ctrl=keys[VK_CONTROL];
        keys[VK_CONTROL]=0x80;
        SetKeyboardState(keys);
        SendMessageW(hwnd,WM_KEYDOWN,'0'+step-38,0);
        keys[VK_CONTROL]=ctrl;
        SetKeyboardState(keys);
        break;
    }
    case 44:
        if (!overlay.selectedPreset(anime4k::Automatic)) return;
        key('G'); key(VK_HOME); key(VK_RETURN);
        break;
    case 45:
        if (!overlay.selectedPreset(anime4k::Off)) return;
        click(910,497);
        break;
    case 46:
        if (!window.fullscreen) return;
        key(VK_ESCAPE);
        break;
    case 47:
        if (window.fullscreen) return;
        SetWindowPos(hwnd,nullptr,0,0,560,350,SWP_NOMOVE|SWP_NOACTIVATE|SWP_NOZORDER);
        key('G');
        break;
    case 48: if (!overlay.showPresets()) return; key(VK_ESCAPE); key(VK_SPACE); break;
    case 49:
        if (s.paused || !overlay.hidden()) return;
        PostMessageW(hwnd,WM_MOUSEMOVE,0,MAKELPARAM(230,100));
        break;
    case 50:
        if (overlay.hidden() || overlay.mailbox.statsEnabled || s.stats.width) return;
        key('D');
        break;
    case 51:
        if (!overlay.statistics || !s.stats.width || !std::isfinite(s.stats.syncMs) ||
            overlay.timing.gpuMs<=0 || overlay.timing.fps<=0) return;
        std::printf("stats source=%dx%d fps=%.2f presented=%.2f gpu=%.3f drops=%lld decoder=%s codec=%s sync_ms=%.2f\n",
            s.stats.width,s.stats.height,s.stats.fps,overlay.timing.fps,overlay.timing.gpuMs,
            static_cast<long long>(s.stats.drops),s.stats.decoder.c_str(),s.stats.codec.c_str(),s.stats.syncMs);
        key(VK_ESCAPE);
        break;
    case 52:
        if (overlay.statistics || overlay.mailbox.statsEnabled || s.stats.width) return;
        key('C'); key(VK_END); key(VK_RETURN);
        key(VK_HOME); key(VK_DOWN); key(VK_DOWN); key(VK_RETURN);
        break;
    case 53: {
        POINT point{};
        if (!overlay.menuItem(ui::SyncMenu,0,point)) return;
        click(point.x,point.y);
        break;
    }
    case 54:
        if (std::string_view(s.timing.state)=="Manual timing") return;
        key(VK_HOME); key(VK_DOWN); key(VK_DOWN); key(VK_RETURN);
        break;
    case 55: {
        if (s.timing.mode!=2 || std::string_view(s.timing.state)!="Off") return;
        ui::SubtitlePrefs saved;
        saved.load(overlay.prefs.ini);
        if (saved.value[ui::SubtitlePrefs::AutoSync]!=2) return;
        key(VK_END); key(VK_RETURN);
        break;
    }
    case 56:
        if (s.timing.mode!=0) return;
        key(VK_ESCAPE); key(VK_ESCAPE); key(VK_ESCAPE);
        key('C'); key(VK_END); key(VK_UP); key(VK_UP); key(VK_RETURN);
        break;
    case 57: {
        POINT pt{};
        if (!overlay.menuItem(ui::SyncMenu,0,pt)) return;
        key(VK_ESCAPE); key(VK_ESCAPE);
        key('H');
        break;
    }
    case 58: {
        POINT pt{};
        if (!overlay.menuItem(ui::Hdr,0,pt) || overlay.menuItem(ui::Hdr,1,pt)) return;
        click(pt.x,pt.y);
        break;
    }
    case 59: {
        if (overlay.color.presented!=(overlay.color.display?hdr::CinemaHDR:hdr::CinemaSDR) ||
            overlay.color.mode!=hdr::Cinematic || overlay.color.failed) return;
        std::printf("Cinematic HDR display_peak=%d output_mode=%d\n",overlay.color.display,int(overlay.color.presented));
        ui::Overlay restored;
        restored.prefs.ini=overlay.prefs.ini;
        restored.loadVideoOutput();
        if (restored.color.mode!=hdr::Cinematic) return;
        restored.color.presented=hdr::CinemaSDR;
        if (wcscmp(restored.hdrIndicator().label,L"HDR") || restored.hdrIndicator().ink!=0x72caff ||
            restored.color.output()!=L"Cinematic SDR") return;
        key(VK_ESCAPE);
        overlay.mailbox.enqueue("time-pos","4");
        key('C'); key(VK_HOME); key(VK_DOWN); key(VK_RETURN);
        overlay.enhancement.requested=anime4k::Balanced;
        break;
    }
    case 60:
        if (s.text!="English subtitles" || !overlay.selectedPreset(anime4k::Balanced)) return;
        // The earlier compact-window check resized the client. Click the
        // actual PiP button at a deterministic 960 x 540 client size.
        {
            RECT r{0,0,960,540};
            AdjustWindowRect(&r,WS_OVERLAPPEDWINDOW,FALSE);
            SetWindowPos(hwnd,nullptr,0,0,r.right-r.left,r.bottom-r.top,SWP_NOMOVE|SWP_NOZORDER);
            SendMessageW(hwnd,repaint,0,0);
            click(859,497);
        }
        break;
    case 61: {
        if (!overlay.pip || !(GetWindowLongPtrW(hwnd,GWL_EXSTYLE)&WS_EX_TOPMOST)) return;
        if (overlay.hdrIndicator().ink!=0xbb98ff) return;
        RECT client{};
        if (!GetClientRect(hwnd,&client) || client.right!=480 || client.bottom!=270) return;
        RECT r{0,0,640,300};
        SendMessageW(hwnd,WM_SIZING,WMSZ_RIGHT,reinterpret_cast<LPARAM>(&r));
        if (r.bottom!=360) return;
        break;
    }
    case 62:
        if (!overlay.pip || s.text!="English subtitles" || !overlay.selectedPreset(anime4k::Balanced) ||
            overlay.color.mode!=hdr::Cinematic || overlay.color.failed || !overlay.hidden()) return;
        if (s.time<6 || overlay.color.presented!=(overlay.color.display?hdr::CinemaHDR:hdr::CinemaSDR)) return;
        PostMessageW(hwnd,WM_MOUSEMOVE,0,MAKELPARAM(110,80));
        break;
    case 63: {
        if (overlay.hidden()) return;
        RECT before{},after{};
        GetWindowRect(hwnd,&before);
        SendMessageW(hwnd,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(110,80));
        SendMessageW(hwnd,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(80,60));
        SendMessageW(hwnd,WM_LBUTTONUP,0,MAKELPARAM(110,80));
        GetWindowRect(hwnd,&after);
        if (after.left!=before.left-30 || after.top!=before.top-20) return;
        click(240,135);
        break;
    }
    case 64:
        if (!s.paused) return;
        click(240,220);
        break;
    case 65:
        if (std::abs(s.time-15)>1 || s.text!="English subtitles") return;
        click(304,135);
        break;
    case 66:
        if (std::abs(s.time-25)>1) return;
        click(176,135);
        break;
    case 67:
        if (std::abs(s.time-15)>1) return;
        click(30,246);
        break;
    case 68:
        if (s.muted) return;
        click(30,246);
        click(415,27);
        break;
    case 69:
        if (overlay.pip || !s.paused || std::abs(s.time-15)>1 || s.text!="English subtitles" ||
            !overlay.selectedPreset(anime4k::Balanced) || overlay.color.mode!=hdr::Cinematic) return;
        key('H'); key(VK_SPACE);
        break;
    case 70: {
        if (overlay.color.presented!=hdr::Standard || overlay.color.mode!=hdr::Auto) return;
        ui::Overlay restored;
        restored.prefs.ini=overlay.prefs.ini;
        restored.color.mode=hdr::Cinematic;
        restored.loadVideoOutput();
        if (restored.color.mode!=hdr::Auto) return;
        restored.color.presented=hdr::Native;
        if (wcscmp(restored.hdrIndicator().label,L"SDR") || restored.hdrIndicator().ink!=0xffffff) return;
        key(VK_ESCAPE);
        break;
    }
    case 71:
        if (overlay.color.mode!=hdr::Auto) return;
        click(859,497);
        break;
    case 72:
        if (!overlay.pip) return;
        key(VK_F11);
        break;
    case 73:
        if (overlay.pip || !window.fullscreen) return;
        key(VK_ESCAPE);
        break;
    case 74:
        if (window.fullscreen) return;
        click(859,497);
        break;
    case 75:
        if (!overlay.pip) return;
        key(VK_TAB); key(VK_RETURN); // Close is the first compact control.
        break;
    default: return;
    }
    std::printf("UI step %d passed\n",step++);
    std::fflush(stdout);
    deadline=GetTickCount64()+6500;
}
}

// Sample a fixed mid-gray patch on the very first frame of each transition.
static bool exposureTest() {
    using Microsoft::WRL::ComPtr;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> dc;
    video::checkDX(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,nullptr,0,
        D3D11_SDK_VERSION,&device,nullptr,&dc),"Exposure device");
    constexpr UINT w=128,h=72;
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width=w; desc.Height=h; desc.MipLevels=desc.ArraySize=desc.SampleDesc.Count=1;
    desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;
    desc.BindFlags=D3D11_BIND_RENDER_TARGET;
    ComPtr<ID3D11Texture2D> output,readback;
    video::checkDX(device->CreateTexture2D(&desc,nullptr,&output),"Exposure output");
    desc.Usage=D3D11_USAGE_STAGING;
    desc.BindFlags=0;
    desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    video::checkDX(device->CreateTexture2D(&desc,nullptr,&readback),"Exposure readback");
    hdr::Pass pass;
    pass.attach(device.Get(),output.Get());
    pass.prepareCinema(device.Get());
    int64_t time=0;
    auto sample=[&](uint16_t level) {
        // Half-float RGB input, 0x3800 is 0.5.
        std::vector<uint16_t> pixels(w*h*4,level);
        for (UINT y=28;y<44;++y)
            std::fill_n(pixels.data()+4*(w*y+56),16*4,0x3800);
        dc->UpdateSubresource(pass.input(),0,nullptr,pixels.data(),w*8,0);
        time+=41666667;
        pass.draw(dc.Get(),w,h,hdr::CinemaSDR,0,time,false);
        dc->CopyResource(readback.Get(),output.Get());
        D3D11_MAPPED_SUBRESOURCE data{};
        video::checkDX(dc->Map(readback.Get(),0,D3D11_MAP_READ,0,&data),"Exposure sample");
        int green=static_cast<const BYTE*>(data.pData)[h/2*data.RowPitch+w/2*4+1];
        dc->Unmap(readback.Get(),0);
        return green;
    };
    int dark=sample(0);
    int cut=sample(0x3c00);
    int held=sample(0x3c00);
    int back=sample(0);
    // Start adapting from 0.5 to 0.375 so restoring the raw level instead
    // of the pre-flash exposure would give a measurably different result.
    pass.resetExposure();
    sample(0x3800);
    int adapting=sample(0x3600);
    int flash=sample(0x3c00);
    int restored=sample(0x3600);
    pass.resetExposure();
    int settled=sample(0x3600);
    std::printf("Exposure dark=%d cut=%d held=%d back=%d adapting=%d flash=%d restored=%d\n",
                dark,cut,held,back,adapting,flash,restored);
    return dark>cut && cut==held && back==dark && flash==cut &&
           restored==adapting && restored!=settled;
}

int wmain(int argc,wchar_t** argv) {
    if (!exposureTest()) return 42;
    audio::Dialogue detector;
    int index=0;
    auto feed=[&](int count,float probability){
        while(count-->0) detector.observe(probability,index++*.032,.032);
    };
    feed(4,.9f);
    feed(8,.1f);
    if(detector.result.speaking || detector.result.segments) return 21;
    feed(5,.8f);
    feed(7,.1f);
    if(!detector.result.speaking || detector.result.segments) return 22;
    feed(2,.4f);
    feed(8,.1f);
    if(detector.result.speaking || detector.result.segments!=1 ||
       std::abs(detector.result.start-12*.032)>.0001 ||
       std::abs(detector.result.end-26*.032)>.0001) return 23;
    if (argc!=2) return 2;
    if (ui::timestamp(83)!=L"1:23" || ui::timestamp(522)!=L"8:42" || ui::timestamp(3700)!=L"1:01:40") return 6;
    Window window;
    // Check both native episode commands and the disabled state without ending playback.
    for (auto [mask,key,name] : {std::tuple{1,'P',"previous"},std::tuple{2,'N',"next"}}) {
        ui::Overlay controls;
        std::atomic<int> available{0};
        controls.navigation=&available;
        controls.key(nullptr,key);
        if (controls.destination) return 7;
        available=mask;
        controls.key(nullptr,key);
        if (!controls.destination || std::string_view(controls.destination)!=name) return 8;
        MSG close{};
        PeekMessageW(&close,nullptr,WM_CLOSE,WM_CLOSE,PM_REMOVE);
    }
    WNDCLASSW wc{};
    wc.lpfnWndProc=[](HWND hwnd,UINT msg,WPARAM w,LPARAM l)->LRESULT {
        if (msg==WM_APP+20) {
            drive(hwnd);
            return 0;
        }
        return windowProc(hwnd,msg,w,l);
    };
    wc.lpszClassName=windowClass;
    wc.hInstance=GetModuleHandleW(nullptr);
    if (!RegisterClassW(&wc)) return 3;
    RECT r{0,0,960,540};
    AdjustWindowRect(&r,WS_OVERLAPPEDWINDOW,FALSE);
    auto hwnd=CreateWindowW(windowClass,L"UI test",WS_OVERLAPPEDWINDOW,0,0,r.right-r.left,r.bottom-r.top,
                           nullptr,nullptr,wc.hInstance,&window);
    if (!hwnd) return 4;
    folder=std::filesystem::absolute(argv[1]).parent_path();
    if (ui::subtitleFile(folder/L"missing.srt") || ui::subtitleFile(argv[1])) return 9;
    // Filename hints alone must not turn English or signs into dialogue.
    for (auto name:{"english.ar.srt","show.fa.srt","show.signs.ar.srt","dialogue.srt"}) {
        auto file=folder/name;
        std::ofstream out(file,std::ios::binary);
        out<<"1\n00:00:00,000 --> 00:00:02,000\n";
        if (std::string_view(name)=="english.ar.srt") out<<"Hello there";
        else out<<"\u0645\u0631\u062d\u0628\u0627 \u0645\u0627\u0630\u0627 \u062a\u0641\u0639\u0644";
        out.close();
        if (ui::importedArabic(file)!=(std::string_view(name)=="dialogue.srt")) return 42;
    }
    // A regular cadence has multiple plausible offsets. Sparse or interrupted
    // samples and implausibly large differences must also remain untouched.
    for (int mode=0; mode<5; ++mode) {
        ui::SubtitleSync sync;
        double t=0;
        for (int i=0;i<15;++i) {
            double d=mode==0?2:mode==1?12:mode==2?.1:mode==3?1:-1.25;
            for (int j=0;j<4;++j) {
                sync.sample(t,{t-j*.5,t-j*.5+.7},{t-j*.5+d,t-j*.5+d+.7});
                t+=.5;
            }
            if (mode==3 && i%4==3) t+=30;
            if (mode!=0) t+=.04*((i*i+3*i)%13);
        }
        if (sync.correction!=(mode==4?-1.25:0)) { std::fprintf(stderr,"sync %d: %.2f\n",mode,sync.correction); return 14; }
    }
    // A distinctive 300 ms shift should move, an isolated bad line should not.
    for(double lag:{0.,.2,.3,-.3}){
        ui::SubtitleSync sync;
        for(int i=0;i<20;++i){
            double t=1+i*2.4+(i%3)*.37;
            double d=lag+(i==3?.95:0);
            sync.sample(t,{t+d,t+d+1},{t,t+1});
            double next=1+(i+1)*2.4+((i+1)%3)*.37;
            for(double u=t+.5;u<next;u+=.5)sync.sample(u,{-1,-1},{-1,-1});
        }
        if(!sync.done || std::abs(sync.correction+lag)>.02)return 75;
    }
    // Read-only UTF-16, short WebVTT timestamps and overlapping ASS layers.
    {
        auto file=folder/L"index-utf16.vtt";
        std::ofstream out(file,std::ios::binary);
        out<<"\xff\xfe";
        for(char c:std::string("WEBVTT\n\n01:02.125 --> 01:03.500\nLine\n"))out.put(c).put(0);
        out.close();
        ui::SubtitleSync sync;
        sync.loadTimings(file);
        if(sync.index.size()!=1 || sync.index[0].start!=62.125)return 76;
        std::ofstream ass(folder/L"index-layers.ass");
        ass<<"Dialogue: 0,0:00:03.00,0:00:05.00,Default,,0,0,0,,{\\k25}Song\n"
             "Dialogue: 0,0:00:06.00,0:00:08.00,Default,,0,0,0,,Text\n"
             "Dialogue: 1,0:00:06.00,0:00:08.00,Default,,0,0,0,,Text\n";
        ass.close();
        ui::SubtitleSync layers;
        layers.loadTimings(folder/L"index-layers.ass");
        if(layers.index.size()!=1 || layers.index.front().start!=6)return 77;
    }
    // Reacquire after an edit even when the earlier alignment is still
    // in the observation window. A seek must restore the correct segment.
    for (int mode=0;mode<4;++mode) {
        ui::SubtitleSync sync;
        sync.allowDrift=mode!=2;
        const bool audio=mode==1;
        const double offsets[]={1.6,19.2,-3.5};
        for (int scene=0;scene<3;++scene) {
            double t=40+scene*90;
            for (int i=0;i<15;++i) {
                double d=offsets[scene],len=.8+.13*(i%5);
                if (mode==3) sync.index.push_back({t-d,t-d+len});
                t+=1.9+.17*((i*i+3*i)%13);
            }
        }
        unsigned count=0;
        for (int scene=0;scene<3;++scene) {
            double t=40+scene*90;
            for (int i=0;i<15;++i) {
                double d=offsets[scene],len=.8+.13*(i%5);
                auto sample=[&](double time,ui::SubtitleSync::Cue a,ui::SubtitleSync::Cue b){
                    if (audio) sync.sampleSpeech(time,a,b,1,++count);
                    else sync.sample(time,a,b);
                };
                sample(t,{t-d,t-d+len},{t,t+len});
                double next=t+1.9+.17*((i*i+3*i)%13);
                for (double u=t+.5;u<next;u+=.5) sample(u,{-1,-1},{-1,-1});
                t=next;
            }
            if (std::abs(sync.correction-offsets[mode==2?0:scene])>.05) {
                std::fprintf(stderr,"Segment %d mode %d: %.2f\n",scene,mode,sync.correction);
                return 43;
            }
        }
        if (mode==2) continue;
        for (int scene:{1,0,2}) {
            sync.advance(45+90*scene);
            if (std::abs(sync.correction-offsets[scene])>.05) return 44;
        }
    }
    // Learning the second scene first must not lock the earlier scene at zero.
    for (bool audio:{false,true}) {
        ui::SubtitleSync sync;
        sync.accept(100,8.4,9,audio);
        sync.advance(10);
        if (sync.done || sync.correction || sync.matched) return 46;
        double t=10;
        for (int i=0;i<15;++i) {
            double next=t+1.9+.17*((i*i+3*i)%13);
            for (double u=t;u<next;u+=.5) {
                ui::SubtitleSync::Cue a{-1,-1},b{-1,-1};
                if (u==t) { a={t-1.2,t-.4}; b={t,t+.8}; }
                if (audio) sync.sampleSpeech(u,a,b,1,100+i);
                else sync.sample(u,a,b);
            }
            t=next;
        }
        if (!sync.done || std::abs(sync.correction-1.2)>.05) return 47;
        sync.advance(115);
        if (sync.correction!=8.4) return 48;
        sync.advance(20);
        if (std::abs(sync.correction-1.2)>.05) return 49;
    }
    // A single end card or an unrelated pair must never move the clock.
    for (int mode=0;mode<4;++mode) {
        ui::SubtitleSync sync;
        sync.duration=300;
        sync.accept(20,6,9,false);
        sync.index={{100,103},{180,183},{260,263},{264,266}};
        sync.reference={{270,273}};
        if (sync.closingPair()) return 45;
        sync.reference.push_back({mode==1?275.:274.,276});
        if (mode==2) sync.duration=600;
        if (mode==3) sync.index[1].end=250,sync.index[0].end=150;
        if (sync.closingPair()!=(mode==0)) return 46;
        if (mode==0 && (sync.correction!=10 || sync.matched!=2)) return 47;
    }
    // Simulate 100 ms polling. Completed intervals arrive after the quiet
    // period. Reject periodic, interrupted, silent and incompatible evidence.
    for (int mode=0;mode<8;++mode) {
        ui::SubtitleSync sync;
        const double delta=mode==0?1.6:mode==1?-1.2:mode==2?.15:mode==3?12:2;
        std::vector<ui::SubtitleSync::Cue> lines;
        double t=3;
        for (int i=0;i<15;++i) {
            lines.push_back({t,t+1});
            t+=mode==4?2.5:2.1+.13*((i*i+3*i)%13);
        }
        for (int k=0;k<600;++k) {
            double now=k*.1;
            ui::SubtitleSync::Cue cue{-1,-1},segment{-1,-1};
            for (size_t i=0;i<lines.size();++i) {
                auto line=lines[i];
                if (line.start<=now && now<line.end) cue=line;
                double start=line.start+delta+(int(i%3)-1)*.08;
                double end=start+(mode==6?3:1.1);
                if (end+.26<=now) segment={start,end};
            }
            sync.sampleSpeech(now,cue,segment,mode==5?k/100:0,mode==7?0:k);
        }
        if (sync.audioMatched!=(mode<3) || std::abs(sync.correction-(mode==0?1.6:mode==1?-1.2:0))>.1)
            return 24+mode;
    }
    // Both drift directions, outliers, stable timing, ambiguous cadence,
    // scene jumps and interrupted data. Poll in media time as Desktop does.
    for (int mode=0;mode<8;++mode) {
        ui::SubtitleSync sync;
        double t=3;
        for (int i=0;i<32;++i) {
            double slope=mode==0?-.025:mode==1?.035:mode==2?0:mode==3?.025:
                         mode==4?0:mode==5?.08:mode==6?.025:.012;
            double d=.4+slope*t+(mode==4 && i>14?1:0)+(mode==7 && i%8==1?.9:0);
            if (mode==6 && i%7==0) t+=30;
            if (mode==1)
                sync.sampleSpeech(t,{t-d,t-d+1},{t,t+1},1,i+1);
            else
                sync.sample(t,{t-d,t-d+1},{t,t+1});
            double gap=mode==3?2.5:1.8+.17*((i*i+3*i)%13);
            for (double u=t+.5;u<t+gap;u+=.5) {
                if (mode==1) sync.sampleSpeech(u,{-1,-1},{-1,-1},1,i+1);
                else sync.sample(u,{-1,-1},{-1,-1});
            }
            t+=gap;
        }
        double expected=mode==0?-.025:mode==1?.035:mode==7?.012:0;
        if (std::abs(sync.rate-expected)>.0001) {
            std::fprintf(stderr,"drift %d: %.5f\n",mode,sync.rate);
            return 32+mode;
        }
        if (expected) {
            sync.advance(10);
            if (std::abs(sync.correction-.4-expected*10)>.04) return 40;
        }
    }
    // A previously calibrated segment must retain its drift after a cut and seek.
    {
        ui::SubtitleSync s;
        s.done=true;
        s.rate=.01;s.anchor=0;s.from=0;s.to=80;s.matched=15;
        s.accept(100,-5,9,false);
        s.advance(60);
        if(s.rate!=.01 || std::abs(s.correction-.6)>.01)return 78;
        s.advance(110);
        if(s.rate || s.correction!=-5)return 79;
    }
    // A 0.1% clock mismatch only becomes distinguishable over minutes.
    {
        ui::SubtitleSync sync;
        double t=1;
        for (int i=0;i<210;++i) {
            sync.sample(t,{t*1.001,t*1.001+1},{t,t+1});
            if(t>240 && !sync.rate)return 80;
            double next=t+1.8+.17*((i*i+3*i)%13);
            for (double u=t+.5;u<next;u+=.5) sync.sample(u,{-1,-1},{-1,-1});
            t=next;
        }
        if (std::abs(sync.rate+.001)>.0001 || std::abs(sync.correction+.001*t)>.05) return 41;
    }
    ui::SubtitlePrefs initial;
    initial.ini=folder/L"test-subtitles.ini";
    initial.value[ui::SubtitlePrefs::LanguageRow]=0;
    if (!ui::arabicTrack("AR-sa",L"") || !ui::arabicTrack("ARA",L"") ||
        !ui::arabicTrack("und",ui::subtitleWords(L"[Arabic]")) ||
        ui::arabicTrack("fas",ui::subtitleWords(L"Arabic")) ||
        ui::arabicTrack("und",ui::subtitleWords(L"Commentary")) ||
        ui::arabicPriority(ui::subtitleWords(L"Signs & Songs"),false,true,true)) return 13;
    for (int i=0;i<ui::SubtitlePrefs::Reset;++i)
        if (i!=ui::SubtitlePrefs::Delay && !initial.save(i)) return 10;
    window.overlay.prefs.load(initial.ini);
    window.overlay.window=hwnd;
    window.overlay.title=L"Dekoy Player";
    window.bridge.muted=true;
    window.bridge.volumePreference.file=folder/L"test-volume.ini";
    window.bridge.control(nullptr,hwnd,"heading Test series\tS1 E3");
    window.bridge.control(nullptr,hwnd,"transfer 3 768 42 Test group");
    if (window.bridge.transfer.seeds!=-1) return 11;
    window.bridge.control(nullptr,hwnd,"transfer2 3 768 42 31 6 2 Test group");
    if (window.bridge.transfer.providers!=31 || window.bridge.transfer.seeds!=5 ||
        window.bridge.transfer.attempt!=2) return 12;
    window.bridge.navigation=2;
    window.bridge.control(nullptr,hwnd,"accent "+std::to_string(0xbb98ff));
    window.bridge.cues.countdownEnabled=true;
    double resume=0;
    deadline=GetTickCount64()+8000;
    // Posted messages keep input checks running even with continuous frame updates.
    std::jthread driver([hwnd](std::stop_token stop) {
        while (!stop.stop_requested()) {
            std::this_thread::sleep_for(std::chrono::milliseconds(220));
            PostMessageW(hwnd,WM_APP+20,0,0);
        }
    });
    try { play(hwnd,window,argv[1],false,false,resume); }
    catch (const std::exception& e) { std::fprintf(stderr,"%s\n",e.what()); return 6; }
    driver.request_stop();
    driver.join();
    DestroyWindow(hwnd);
    const auto level=GetPrivateProfileIntW(L"Player",L"VolumeTenths",1000,window.bridge.volumePreference.file.c_str());
    if (level<470 || level>530) return 14;
    return failed || step!=76;
}
