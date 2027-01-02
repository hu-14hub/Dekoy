#pragma once
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>
#include <array>
#include <atomic>
#include <mutex>
#include <thread>

namespace audio {
using Microsoft::WRL::ComPtr;

// The pinned MinGW SDK lacks audioclientactivationparams.h. Use the documented
// AUDIOCLIENT_ACTIVATION_PARAMS layout, restricted to this process tree.
struct Activation {
    DWORD type=1, pid=GetCurrentProcessId(), mode=0;
};
static_assert(sizeof(Activation)==12);
struct Ready final : IActivateAudioInterfaceCompletionHandler {
    std::atomic<ULONG> refs{1};
    HANDLE event=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    ~Ready(){ if(event) CloseHandle(event); }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** out) override {
        if(!out) return E_POINTER;
        *out=nullptr;
        if(id!=IID_IUnknown && id!=__uuidof(IActivateAudioInterfaceCompletionHandler)
            && id!=__uuidof(IAgileObject)) return E_NOINTERFACE;
        *out=static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count=--refs;
        if(!count) delete this;
        return count;
    }
    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation*) override {
        SetEvent(event);
        return S_OK;
    }
};

// One 20 ms window of rendered 16 kHz signed mono PCM, with estimated media time.
struct Frame {
    std::array<int16_t,320> pcm{};
    double position=0,rate=1;
    unsigned generation=0;
};
class Mono {
    std::mutex lock;
    std::array<Frame,100> ring{};
    unsigned head=0,count=0,generation=0;
    double position=0,speed=1,observed=0;
    static double clockSeconds(){
        LARGE_INTEGER now,freq;
        QueryPerformanceFrequency(&freq);
        QueryPerformanceCounter(&now);
        return double(now.QuadPart)/freq.QuadPart;
    }
    int64_t track=0;
    bool active=false;
    std::atomic<unsigned> frames{0},nonSilent{0};
    std::atomic<bool> ready{false};
    std::jthread worker;

    void run(std::stop_token stop) {
        Activation params;
        PROPVARIANT data{};
        data.vt=VT_BLOB;
        data.blob={sizeof(params),reinterpret_cast<BYTE*>(&params)};
        ComPtr<Ready> callback;
        callback.Attach(new Ready);
        ComPtr<IActivateAudioInterfaceAsyncOperation> op;
        if(!callback->event || FAILED(ActivateAudioInterfaceAsync(L"VAD\\Process_Loopback",
            __uuidof(IAudioClient),&data,callback.Get(),&op))) return;
        for(int i=0;WaitForSingleObject(callback->event,20)!=WAIT_OBJECT_0;++i)
            if(i>=100 || stop.stop_requested()) return;
        HRESULT result=E_FAIL;
        ComPtr<IUnknown> object;
        ComPtr<IAudioClient> client;
        if(FAILED(op->GetActivateResult(&result,&object)) || FAILED(result) || !object ||
           FAILED(object.As(&client))) return;
        WAVEFORMATEX format{WAVE_FORMAT_PCM,1,16000,32000,2,16,0};
        if(FAILED(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_LOOPBACK|AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM|AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            1000000,0,&format,nullptr))) return;
        ComPtr<IAudioCaptureClient> capture;
        if(FAILED(client->GetService(IID_PPV_ARGS(&capture))) || FAILED(client->Start())) return;
        ready=true;
        Frame frame;
        size_t used=0;
        double next=-1;
        while(!stop.stop_requested()){
            UINT32 n=0;
            DWORD flags=0;
            BYTE* raw=nullptr;
            UINT64 timestamp=0;
            auto hr=capture->GetBuffer(&raw,&n,&flags,nullptr,&timestamp);
            if(FAILED(hr)) break;
            if(hr==AUDCLNT_S_BUFFER_EMPTY){ Sleep(8); continue; }
            {
                std::lock_guard guard(lock);
                if(!active || frame.generation!=generation || (flags&AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY)){
                    used=0;
                    frame.generation=generation;
                    next=-1;
                }
                if(active){
                    // WASAPI timestamps the first sample in 100 ns QPC units.
                    // Fall back to the media clock for invalid or stale timestamps.
                    double age=timestamp*1e-7-observed;
                    double packet=position;
                    if(!(flags&AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR) && std::abs(age)<.2)
                        packet=std::max(0.,position+age*speed);
                    if(next<0 || std::abs(next-packet)>.25) next=packet;
                    auto samples=reinterpret_cast<const int16_t*>(raw);
                    for(UINT32 i=0;i<n;++i){
                        frame.pcm[used++]=(flags&AUDCLNT_BUFFERFLAGS_SILENT)?0:samples[i];
                        if(used!=frame.pcm.size()) continue;
                        frame.position=next;
                        frame.rate=speed;
                        next+=.02*speed;
                        used=0;
                        ring[head]=frame;
                        head=(head+1)%ring.size();
                        count=std::min<unsigned>(count+1,ring.size());
                        ++frames;
                        if(std::any_of(frame.pcm.begin(),frame.pcm.end(),[](int v){return std::abs(v)>8;})) ++nonSilent;
                    }
                }
            }
            if(FAILED(capture->ReleaseBuffer(n))) break;
        }
        ready=false;
        client->Stop();
    }
public:
    void start(){
        if(GetEnvironmentVariableW(L"DEKOY_DISABLE_MONO",nullptr,0)) return;
        try {
            worker=std::jthread([this](std::stop_token stop){
                if(FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED))) return;
                try { run(stop); } catch(...) { ready=false; }
                CoUninitialize();
            });
        } catch(...) {} // Optional analysis cannot prevent playback.
    }
    void update(double time,double rate,int64_t aid,bool playing,bool seek){
        std::lock_guard guard(lock);
        playing=playing && aid>0;
        if(seek || track!=aid || speed!=rate || playing!=active || time<position-.05 || time>position+1){
            ++generation;
            count=head=0;
        }
        active=playing;
        track=aid;
        position=time;
        observed=clockSeconds();
        speed=rate;
    }
    bool pop(Frame& frame){
        std::lock_guard guard(lock);
        if(!count) return false;
        frame=ring[(head+ring.size()-count)%ring.size()];
        --count;
        return true;
    }
    bool available() const {return ready.load();}
    unsigned total() const {return frames.load();}
    unsigned signalFrames() const {return nonSilent.load();}
    unsigned epoch() const {return generation;}
};
}
