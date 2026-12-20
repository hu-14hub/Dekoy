// Exercise the real renderer, input handlers and mpv client in a hidden window.
#include "main.cpp"

namespace {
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
        failed=true;
        window.done=true;
        return;
    }
    switch (step) {
    case 0:
        if (s.duration<29 || s.time<.4 || s.audio.size()!=2 || s.subs.size()!=2) return;
        click(480,492);
        break;
    case 1:
        if (!s.paused || std::string_view(s.prompt.kind)!="intro") return;
        click(852,359);
        break;
    case 2:
        if (std::abs(s.time-5)>.2 || s.prompt.target) return;
        overlay.mailbox.enqueue("time-pos","25.5");
        break;
    case 3:
        if (std::string_view(s.prompt.kind)!="outro" || s.prompt.countdown!=5) return;
        key('I');
        break;
    case 4:
        if (std::abs(s.time-28)>.2 || s.prompt.target || !s.prompt.countdown) return;
        click(903,359);
        break;
    case 5:
        if (!window.bridge.cues.canceled || s.prompt.countdown) return;
        overlay.mailbox.enqueue("time-pos","1");
        break;
    case 6:
        if (s.time>2 || !s.paused) return;
        click(551,492);
        break;
    case 7:
        if (s.time<10) return;
        click(409,492);
        break;
    case 8:
        if (s.time>4) return;
        PostMessageW(hwnd,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(70,431));
        PostMessageW(hwnd,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(480,431));
        PostMessageW(hwnd,WM_LBUTTONUP,0,MAKELPARAM(480,431));
        break;
    case 9:
        if (std::abs(s.time-s.duration*.5)>1) return;
        click(129,492);
        break;
    case 10:
        if (s.volume<47 || s.volume>53 || s.muted) return;
        click(48,492);
        break;
    case 11:
        if (!s.muted) return;
        click(753,492);
        break;
    case 12: key(VK_END); key(VK_RETURN); break;
    case 13:
        if (!s.audio[1].selected) return;
        click(803,492);
        break;
    case 14: click(790,380); break;
    case 15:
        if (!s.subs[1].selected) return;
        key('C'); key(VK_HOME); key(VK_RETURN);
        break;
    case 16:
        if (!s.subs.front().selected) return;
        click(860,492);
        break;
    case 17: key(VK_DOWN); key(VK_RETURN); break;
    case 18:
        if (s.speed!=1.25) return;
        click(917,492);
        break;
    case 19:
        if (!window.fullscreen) return;
        key(VK_ESCAPE);
        break;
    case 20:
        if (window.fullscreen) return;
        SetWindowPos(hwnd,nullptr,0,0,560,350,SWP_NOMOVE|SWP_NOACTIVATE|SWP_NOZORDER);
        key('S');
        break;
    case 21: key(VK_ESCAPE); key(VK_SPACE); break;
    case 22:
        if (s.paused || !overlay.hidden()) return;
        PostMessageW(hwnd,WM_MOUSEMOVE,0,MAKELPARAM(230,100));
        break;
    case 23:
        if (overlay.hidden()) return;
        key(VK_TAB); key(VK_RETURN);
        break;
    default: return;
    }
    std::printf("UI step %d passed\n",step++);
    std::fflush(stdout);
    deadline=GetTickCount64()+6500;
}
}

int wmain(int argc,wchar_t** argv) {
    if (argc!=2) return 2;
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
    window.overlay.window=hwnd;
    window.overlay.title=L"Dekoy Player";
    window.bridge.muted=true;
    window.bridge.navigation=2;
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
    return failed || step!=24;
}
