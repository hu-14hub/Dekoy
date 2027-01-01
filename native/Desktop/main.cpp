#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <dwmapi.h>
#include <wrl/client.h>
// Use Clang's UUID attributes for the SDK's generated COM interfaces.
#undef __uuidof
#undef MIDL_INTERFACE
#define MIDL_INTERFACE(x) struct __declspec(uuid(x))
#include <WebView2.h>
#include <filesystem>
#include <string>
#include <string_view>
#include <utility>
#include <algorithm>
namespace fs=std::filesystem;
#include "server.h"
#include "playback.h"

namespace {
using Microsoft::WRL::ComPtr;
constexpr wchar_t home[]=L"http://127.0.0.1:4180/";
constexpr wchar_t windowClass[]=L"DekoyDesktop";
constexpr UINT failure=WM_APP+1, recover=WM_APP+3;

// MinGW's WRL provides ComPtr but not Callback.
template<class I,class F,class Signature=decltype(&I::Invoke)> struct Handler;
template<class I,class F,class A,class B>
struct Handler<I,F,HRESULT(STDMETHODCALLTYPE I::*)(A,B)> final : I {
    LONG refs=1;
    F fn;
    explicit Handler(F f):fn(std::move(f)) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** result) override {
        if (!result) return E_POINTER;
        *result=nullptr;
        if (id!=IID_IUnknown && id!=__uuidof(I)) return E_NOINTERFACE;
        *result=static_cast<I*>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override {return InterlockedIncrement(&refs);}
    ULONG STDMETHODCALLTYPE Release() override {
        auto left=InterlockedDecrement(&refs);
        if (!left) delete this;
        return left;
    }
    HRESULT STDMETHODCALLTYPE Invoke(A a,B b) override {fn(a,b);return S_OK;}
};
template<class I,class F> ComPtr<I> callback(F fn) {
    ComPtr<I> result;
    result.Attach(new Handler<I,F>(std::move(fn)));
    return result;
}

struct DesktopShell {
    HWND hwnd=nullptr;
    Server server;
    fs::path root;
    ULONGLONG lastServiceRestart=0,lastViewRestart=0;
    bool restartView=false,restartService=false,navigated=false,lowMemory=false;

    void navigateWhenReady(){
        // Never open the loopback origin before our own child confirms the bind.
        if (!web || !server.ready || navigated || closing || error) return;
        navigated=true;
        SetTimer(hwnd,2,50,nullptr);
        if (FAILED(web->Navigate(home))) fail(L"Cannot open the DEKOY library.");
        controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }

    void recoverComponents(){
        if (closing || error || (!restartView && !restartService)) return;
        if (playing) {
            if (surface) PostMessageW(surface,WM_CLOSE,0,0);
            else if (auto picker=GetLastActivePopup(hwnd);picker!=hwnd) PostMessageW(picker,WM_CLOSE,0,0);
            return;
        }
        KillTimer(hwnd,2);
        navigated=false;
        auto now=GetTickCount64();
        if (restartService) {
            restartService=false;
            if (lastServiceRestart && now-lastServiceRestart<60000)
                return fail(L"The local service repeatedly stopped. Please reopen DEKOY.");
            lastServiceRestart=now;
            if (!server.launch(root)) return fail(L"Cannot restart the local service.");
            SetTimer(hwnd,1,50,nullptr);
        }
        if (restartView) {
            if (lastViewRestart && now-lastViewRestart<60000)
                return fail(L"WebView2 repeatedly stopped. Please reopen DEKOY.");
            lastViewRestart=now;
            if (controller) controller->Close();
            web.Reset();
            controller.Reset();
            lowMemory=false;
            restartView=false;
            initialize();
        }
    }
    HWND surface=nullptr;
    bool playing=false,quitAfterPlayback=false;
    void pollPlayback(){
        if (playing || closing || !controller || !server.ready || restartService || restartView || error) return;
        BYTE marker{};
        DWORD count{};
        // Discard any late commands from the previous session before its successor.
        while (PeekNamedPipe(server.output.h,nullptr,0,nullptr,&count,nullptr) && count) {
            if (!ReadFile(server.output.h,&marker,1,&count,nullptr) || !count) return;
            if (marker>1) continue;
            KillTimer(hwnd,2);
            playing=true;
            const bool wasFullscreen=fullscreen;
            int status=playEmbedded(hwnd,server.output.h,server.input.h,marker==1,fullscreen);
            surface=nullptr;
            playing=false;
            toggle(wasFullscreen);
            resize();
            controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            // Release the Node session only after renderer and HWND teardown.
            const std::string_view end=status ? "FAILED\n" : "DONE\n";
            WriteFile(server.input.h,end.data(),DWORD(end.size()),&count,nullptr);
            if (quitAfterPlayback) PostMessageW(hwnd,WM_CLOSE,0,0);
            else if (restartView || restartService) PostMessageW(hwnd,recover,0,0);
            else SetTimer(hwnd,2,50,nullptr);
            return;
        }
    }
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> web;
    bool fullscreen=false,closing=false;
    WINDOWPLACEMENT saved{};
    LONG_PTR style=0;
    const wchar_t* error=nullptr;
    void fail(const wchar_t* message){
        if (closing || error) return;
        error=message;
        PostMessageW(hwnd,failure,0,0);
    }
    void resize(){
        if (!controller) return;
        RECT bounds{};
        GetClientRect(hwnd,&bounds);
        // Keep the session handle for shutdown even when the player floats independently.
        const bool embedded=surface && IsChild(hwnd,surface);
        const bool hidden=embedded || IsIconic(hwnd);
        controller->put_IsVisible(!hidden);
        if (hidden!=lowMemory && web) {
            lowMemory=hidden;
            ComPtr<ICoreWebView2_19> memory;
            if (SUCCEEDED(web->QueryInterface(__uuidof(ICoreWebView2_19),reinterpret_cast<void**>(memory.GetAddressOf()))))
                memory->put_MemoryUsageTargetLevel(hidden ? COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW :
                                                           COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
        }
        if (embedded) {
            if (bounds.right && bounds.bottom)
                SetWindowPos(surface,HWND_TOP,0,0,bounds.right,bounds.bottom,SWP_NOACTIVATE|SWP_SHOWWINDOW);
            return;
        }
        if (bounds.right && bounds.bottom) controller->put_Bounds(bounds);
    }
    void toggle(bool enable){
        if (enable==fullscreen) return;
        fullscreen=enable;
        if (enable) {
            saved.length=sizeof(saved);
            GetWindowPlacement(hwnd,&saved);
            style=GetWindowLongPtrW(hwnd,GWL_STYLE);
            MONITORINFO m{};
            m.cbSize=sizeof(m);
            GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&m);
            auto r=m.rcMonitor;
            SetWindowLongPtrW(hwnd,GWL_STYLE,(style&~WS_OVERLAPPEDWINDOW)|WS_POPUP);
            SetWindowPos(hwnd,HWND_TOP,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_FRAMECHANGED);
        } else {
            SetWindowLongPtrW(hwnd,GWL_STYLE,style);
            SetWindowPlacement(hwnd,&saved);
            SetWindowPos(hwnd,nullptr,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_FRAMECHANGED);
        }
    }
    void attach(ICoreWebView2Controller* value){
        controller=value;
        if (FAILED(controller->get_CoreWebView2(&web))) return fail(L"Cannot access the WebView2 control.");
        ComPtr<ICoreWebView2Controller2> modern;
        if (SUCCEEDED(controller->QueryInterface(__uuidof(ICoreWebView2Controller2),reinterpret_cast<void**>(modern.GetAddressOf())))) modern->put_DefaultBackgroundColor({255,9,10,12});
        ComPtr<ICoreWebView2Settings> settings;
        if (SUCCEEDED(web->get_Settings(&settings))) {
            settings->put_IsStatusBarEnabled(FALSE);
            settings->put_AreHostObjectsAllowed(FALSE);
            settings->put_IsWebMessageEnabled(FALSE);
        }
        EventRegistrationToken token{};
        if (FAILED(web->add_NavigationStarting(callback<ICoreWebView2NavigationStartingEventHandler>(
            [](auto*,auto* args){
                LPWSTR url=nullptr;
                args->get_Uri(&url);
                if (!url || !std::wstring_view(url).starts_with(home)) args->put_Cancel(TRUE);
                CoTaskMemFree(url);
            }).Get(),&token))) return fail(L"Cannot set the navigation policy.");
        web->add_NewWindowRequested(callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [this](auto*,auto* args){
                args->put_Handled(TRUE);
                BOOL user=FALSE;
                LPWSTR url=nullptr;
                args->get_IsUserInitiated(&user);
                args->get_Uri(&url);
                if (user && url && std::wstring_view(url).starts_with(L"https://"))
                    ShellExecuteW(hwnd,L"open",url,nullptr,nullptr,SW_SHOWNORMAL);
                CoTaskMemFree(url);
            }).Get(),&token);
        web->add_ContainsFullScreenElementChanged(callback<ICoreWebView2ContainsFullScreenElementChangedEventHandler>(
            [this](auto* view,auto*){
                BOOL active=FALSE;
                view->get_ContainsFullScreenElement(&active);
                toggle(active);
            }).Get(),&token);
        web->add_NavigationCompleted(callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](auto*,auto* args){
                BOOL ok=FALSE;
                COREWEBVIEW2_WEB_ERROR_STATUS reason{};
                args->get_IsSuccess(&ok);
                args->get_WebErrorStatus(&reason);
                if (!ok && !restartView && !restartService && reason!=COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED)
                    fail(L"Could not load the DEKOY interface. Check the application files.");
            }).Get(),&token);
        web->add_ProcessFailed(callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](auto*,auto* args){
                COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                args->get_ProcessFailedKind(&kind);
                if (kind==COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED ||
                    kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
                    // Tear down outside the WebView2 callback and native playback loop.
                    restartView=true;
                    PostMessageW(hwnd,recover,0,0);
                }
            }).Get(),&token);
        controller->add_AcceleratorKeyPressed(callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
            [this](auto*,auto* args){
                UINT key{};
                COREWEBVIEW2_KEY_EVENT_KIND kind{};
                COREWEBVIEW2_PHYSICAL_KEY_STATUS status{};
                args->get_VirtualKey(&key);
                args->get_KeyEventKind(&kind);
                args->get_PhysicalKeyStatus(&status);
                if (key==VK_F11 && kind==COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && !status.WasKeyDown) {
                    args->put_Handled(TRUE);
                    PostMessageW(hwnd,WM_APP+2,0,0);
                }
            }).Get(),&token);
        resize();
        navigateWhenReady();
    }
    void initialize(){
        PWSTR folder=nullptr;
        if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData,0,nullptr,&folder)))
            return fail(L"Cannot locate the Windows user profile.");
        auto profile=fs::path(folder)/L"Dekoy"/L"WebView2";
        CoTaskMemFree(folder);
        std::error_code ec;
        fs::create_directories(profile,ec);
        if (ec) return fail(L"Cannot create the DEKOY browser profile.");
        auto handler=callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this](HRESULT hr,ICoreWebView2Environment* env){
                if (closing) return;
                if (FAILED(hr)||!env) return fail(L"Install or repair the Microsoft Edge WebView2 Runtime.");
                auto created=callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [this](HRESULT result,ICoreWebView2Controller* value){
                        if (closing) return;
                        if (FAILED(result)||!value) return fail(L"Cannot start the DEKOY view.");
                        attach(value);
                    });
                if (FAILED(env->CreateCoreWebView2Controller(hwnd,created.Get())))
                    fail(L"Cannot create the desktop view.");
            });
        if (FAILED(CreateCoreWebView2EnvironmentWithOptions(nullptr,profile.c_str(),nullptr,handler.Get())))
            fail(L"Install the Microsoft Edge WebView2 Runtime and reopen DEKOY.");
    }
};

LRESULT CALLBACK proc(HWND h,UINT msg,WPARAM w,LPARAM l){
    if (msg==WM_NCCREATE) {
        auto app=static_cast<DesktopShell*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);
        app->hwnd=h;
        SetWindowLongPtrW(h,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(app));
    }
    auto app=reinterpret_cast<DesktopShell*>(GetWindowLongPtrW(h,GWLP_USERDATA));
    if (!app) return DefWindowProcW(h,msg,w,l);
    switch(msg){
    case WM_PAINT: {
        PAINTSTRUCT ps{};
        HDC dc=BeginPaint(h,&ps);
        if (!app->controller) {
            RECT r{};
            GetClientRect(h,&r);
            int size=MulDiv(80,GetDpiForWindow(h),96);
            DrawIconEx(dc,(r.right-size)/2,(r.bottom-size)/2,
                       reinterpret_cast<HICON>(GetClassLongPtrW(h,GCLP_HICON)),size,size,0,nullptr,DI_NORMAL);
        }
        EndPaint(h,&ps);
        return 0;
    }
    case recover: app->recoverComponents();return 0;
    case WM_TIMER:
        if (w==2) {app->pollPlayback();return 0;}
        if (w!=1 || app->restartService || app->closing || app->error) return 0;
        if (bool wasReady=app->server.ready; !app->server.running()) {
            if (!wasReady) app->fail(L"Local service unavailable. Check Node.js and port 4180.");
            else {
                app->restartService=true;
                PostMessageW(h,recover,0,0);
            }
        } else if (!wasReady && app->server.ready) {
            SetTimer(h,1,1000,nullptr);
            app->navigateWhenReady();
        }
        return 0;
    case WM_APP+2: app->toggle(!app->fullscreen);return 0;
    case WM_SIZE: app->resize();return 0;
    case WM_MOVE:
        if (app->controller) app->controller->NotifyParentWindowPositionChanged();
        return 0;
    case WM_SETFOCUS:
        if (app->surface && IsChild(h,app->surface)) SetFocus(app->surface);
        else if (app->controller) app->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_GETMINMAXINFO:
        reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize={520,420};
        return 0;
    case WM_DPICHANGED:{
        auto r=reinterpret_cast<RECT*>(l);
        SetWindowPos(h,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);
        return 0;
    }
    case failure:
        if (app->error) MessageBoxW(h,app->error,L"DEKOY",MB_ICONERROR);
        PostMessageW(h,WM_CLOSE,0,0);
        return 0;
    case WM_CLOSE:
        if (app->closing) return 0;
        if (app->playing) {
            app->quitAfterPlayback=true;
            if (app->surface) PostMessageW(app->surface,WM_CLOSE,0,0);
            else if (auto picker=GetLastActivePopup(h);picker!=h) PostMessageW(picker,WM_CLOSE,0,0);
            return 0;
        }
        app->closing=true;
        KillTimer(h,2);
        KillTimer(h,1);
        if (app->controller) app->controller->Close();
        app->web.Reset();
        app->controller.Reset();
        DestroyWindow(h);
        return 0;
    case WM_DESTROY: PostQuitMessage(0);return 0;
    }
    return DefWindowProcW(h,msg,w,l);
}

int run(HINSTANCE instance){
    Handle mutex{CreateMutexW(nullptr,FALSE,L"Local\\DekoyDesktopShell")};
    if (mutex.h && GetLastError()==ERROR_ALREADY_EXISTS) {
        if (auto old=FindWindowW(windowClass,nullptr)) {
            if (IsIconic(old)) ShowWindow(old,SW_RESTORE);
            SetForegroundWindow(old);
        }
        return 0;
    }
    wchar_t exe[32768]{};
    if (!GetModuleFileNameW(nullptr,exe,std::size(exe))) return 1;
    DesktopShell app;
    WNDCLASSW wc{};
    wc.hInstance=instance;
    wc.hIcon=LoadIconW(instance,MAKEINTRESOURCEW(101));
    wc.lpfnWndProc=proc;
    wc.lpszClassName=windowClass;
    wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    wc.hbrBackground=static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
    if (!RegisterClassW(&wc)) return 1;
    auto h=CreateWindowW(windowClass,L"DEKOY",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,
        CW_USEDEFAULT,CW_USEDEFAULT,1280,820,nullptr,nullptr,instance,&app);
    if(!h) return 1;
    BOOL dark=TRUE;
    DwmSetWindowAttribute(h,20,&dark,sizeof(dark));
    ShowWindow(h,SW_SHOWMAXIMIZED);
    app.root=fs::path(exe).parent_path();
    if(!app.server.launch(app.root))
        app.fail(L"Cannot launch the local service. Repair the DEKOY installation or check Node.js in development builds.");
    else {
        SetTimer(h,1,50,nullptr);
        app.initialize();
    }
    MSG msg{};
    while(GetMessageW(&msg,nullptr,0,0)>0){
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return app.error?1:0;
}
}
bool desktopLoadPlayer(HWND host){
    static HMODULE runtime=nullptr;
    if (!runtime) {
        auto app=reinterpret_cast<DesktopShell*>(GetWindowLongPtrW(host,GWLP_USERDATA));
        runtime=LoadLibraryExW((app->root/L"libmpv-2.dll").c_str(),nullptr,
                               LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
    }
    return runtime!=nullptr;
}
void desktopSurface(HWND host,HWND child){
    auto app=reinterpret_cast<DesktopShell*>(GetWindowLongPtrW(host,GWLP_USERDATA));
    app->surface=child;
    app->resize();
    SetFocus(child);
}
void desktopFullscreen(HWND host,bool enable){
    reinterpret_cast<DesktopShell*>(GetWindowLongPtrW(host,GWLP_USERDATA))->toggle(enable);
}

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR,int){
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED))) return 1;
    int result=run(instance);
    CoUninitialize();
    return result;
}
