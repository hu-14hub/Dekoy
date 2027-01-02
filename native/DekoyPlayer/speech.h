#pragma once
#include "mono.h"
#include <filesystem>
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>
#undef ORT_API_MANUAL_INIT

namespace audio {
struct Detection {
    bool ready=false, speaking=false;
    unsigned windows=0, segments=0;
    double start=-1,end=-1,onset=-1;
    float peak=0;
};

// Require sustained evidence to open a segment, then tolerate short gaps.
struct Dialogue {
    Detection result{true};
    unsigned voiced=0,quiet=0;
    double first=0,last=0;

    void observe(float probability,double position,double duration){
        ++result.windows;
        result.peak=std::max(result.peak,probability);
        if(probability>=(voiced ? .35f : .55f)){
            if(!voiced) first=position;
            last=position+duration;
            quiet=0;
            if(++voiced>=5){
                result.speaking=true;
                result.onset=first;
            }
        } else if(voiced && (!result.speaking || ++quiet>=8)){
            if(result.speaking){
                ++result.segments;
                result.start=first;
                result.end=last;
            }
            result.speaking=false;
            result.onset=-1;
            voiced=quiet=0;
        }
    }
};

class Speech {
    std::mutex mutex;
    unsigned generation=0;
    Detection latest;
    std::atomic<bool> enabled{false};
    std::jthread worker;

    void publish(unsigned epoch,Detection value){
        std::lock_guard guard(mutex);
        generation=epoch;
        latest=value;
    }

    static std::filesystem::path initialize(){
        wchar_t exe[32768];
        auto len=GetModuleFileNameW(nullptr,exe,std::size(exe));
        if(!len || len>=std::size(exe)) throw std::runtime_error("Unknown player path");
        auto dir=std::filesystem::path(exe).parent_path()/L"vad";
        // Keep the API loaded across episodes. Never search PATH or the working directory.
        auto module=LoadLibraryExW((dir/L"onnxruntime.dll").c_str(),nullptr,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
        auto get=module?reinterpret_cast<decltype(&OrtGetApiBase)>(GetProcAddress(module,"OrtGetApiBase")):nullptr;
        auto api=get?get()->GetApi(ORT_API_VERSION):nullptr;
        if(!api) throw std::runtime_error("ONNX Runtime unavailable");
        Ort::InitApi(api);
        return dir;
    }

    void run(std::stop_token stop,Mono& mono){
        while(!enabled && !stop.stop_requested()) Sleep(20);
        if(stop.stop_requested()) return;
        static const auto dir=initialize();
        Ort::Env env(ORT_LOGGING_LEVEL_ERROR,"DEKOY");
        Ort::SessionOptions opts;
        opts.SetIntraOpNumThreads(1);
        opts.SetInterOpNumThreads(1);
        opts.AddConfigEntry("session.intra_op.allow_spinning","0");
        Ort::Session session(env,(dir/L"silero_vad.onnx").c_str(),opts);
        auto mem=Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
        // Silero v6: 64 samples of context followed by 512 new samples at 16 kHz.
        std::array<float,576> input{};
        std::array<float,256> state{};
        int64_t rate=16000;
        const int64_t shape[]={1,576},hidden[]={2,1,128};
        Ort::Value inputs[]={
            Ort::Value::CreateTensor<float>(mem,input.data(),input.size(),shape,2),
            Ort::Value::CreateTensor<float>(mem,state.data(),state.size(),hidden,3),
            Ort::Value::CreateTensor<int64_t>(mem,&rate,1,nullptr,0)
        };
        const char* names[]={"input","state","sr"};
        const char* outputs[]={"output","stateN"};
        Dialogue dialogue;
        publish(0,dialogue.result);
        Frame frame;
        unsigned epoch=0;
        size_t used=64;
        double next=-1,begin=0;
        while(!stop.stop_requested()){
            if(!enabled){
                while(mono.pop(frame)){}
                if(next>=0)publish(0,{});
                next=-1;
                Sleep(40);
                continue;
            }
            if(!mono.pop(frame)){ Sleep(8); continue; }
            if(epoch!=frame.generation || std::abs(frame.position-next)>.01){
                epoch=frame.generation;
                input.fill(0);
                state.fill(0);
                used=64;
                dialogue={};
            }
            double step=frame.rate/16000.;
            next=frame.position+frame.pcm.size()*step;
            for(size_t i=0;i<frame.pcm.size();++i){
                if(used==64) begin=frame.position+i*step;
                input[used++]=frame.pcm[i]/32768.f;
                if(used!=input.size()) continue;
                auto out=session.Run(Ort::RunOptions{nullptr},names,inputs,3,outputs,2);
                dialogue.observe(*out[0].GetTensorData<float>(),begin,512*step);
                std::copy_n(out[1].GetTensorData<float>(),state.size(),state.begin());
                std::copy_n(input.data()+512,64,input.begin());
                used=64;
                publish(epoch,dialogue.result);
            }
        }
    }
public:
    void enable(bool value){enabled=value;}
    void start(Mono& mono){
        if(GetEnvironmentVariableW(L"DEKOY_DISABLE_MONO",nullptr,0)) return;
        try {
            worker=std::jthread([this,&mono](std::stop_token stop){
                try { run(stop,mono); }
                catch(...) { publish(0,{}); }
            });
        } catch(...) {} // Speech analysis is optional for playback.
    }
    Detection snapshot(unsigned epoch){
        std::lock_guard guard(mutex);
        return epoch==generation ? latest : Detection{latest.ready};
    }
};
}
