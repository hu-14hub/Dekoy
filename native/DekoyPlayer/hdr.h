#pragma once
#include <dxgi1_6.h>
#include <d3dcompiler.h>
#include <atomic>

namespace hdr {
enum Mode { Auto, Expand, Original, Cinematic };
enum Source { Unknown, SDR, PQ, HLG };
enum Output { Standard, Native, Enhanced, CinemaHDR, CinemaSDR, Switching };

constexpr bool isHDR(Output output) {
    return output==Native || output==Enhanced || output==CinemaHDR;
}

constexpr Output choose(Mode mode,Source source,bool ready) {
    if (mode==Cinematic && source==SDR) return ready?CinemaHDR:CinemaSDR;
    if (!ready || mode==Original || source==Unknown) return Standard;
    if (source==PQ || source==HLG) return Native;
    return mode==Expand ? Enhanced : Standard;
}
static_assert(choose(Auto,PQ,true)==Native && choose(Auto,HLG,true)==Native);
static_assert(choose(Auto,SDR,true)==Standard && choose(Expand,SDR,true)==Enhanced);
static_assert(choose(Expand,PQ,true)==Native && choose(Original,PQ,true)==Standard);
static_assert(choose(Auto,PQ,false)==Standard && choose(Expand,SDR,false)==Standard);
static_assert(choose(Cinematic,SDR,false)==CinemaSDR && choose(Cinematic,SDR,true)==CinemaHDR);
static_assert(choose(Cinematic,PQ,true)==Native && choose(Cinematic,HLG,false)==Standard);

struct State {
    std::atomic<Mode> mode{Auto};
    std::atomic<Source> source{Unknown};
    std::atomic<Output> target{Standard};
    std::atomic<int> peak{0};
    std::atomic<bool> failed{false};
    // Window thread only: what was actually presented, not the requested mode.
    Output presented=Standard;
    int display=0;
    std::wstring input() const {
        switch (source.load()) {
            case PQ: return L"HDR · PQ";
            case HLG: return L"HDR · HLG";
            case SDR: return L"SDR";
            default: return L"Detecting…";
        }
    }
    std::wstring output() const {
        if (presented==Native) return L"HDR · scRGB";
        if (presented==Enhanced) return L"SDR → HDR";
        if (presented==CinemaHDR) return L"Cinematic HDR";
        if (presented==CinemaSDR) return L"Cinematic SDR";
        return source==PQ || source==HLG ? L"SDR · Tone mapped" : L"SDR";
    }
};

// The client thread owns all mpv property calls. Do not hold a render lock
// here: changing the video options can request a redraw from the window.
struct Client {
    bool appliedPQ=false;
    void update(mpv_handle* mpv,HWND hwnd,State& s) {
        const auto gamma=property(mpv,"video-params/gamma");
        const Source src=gamma=="pq"?PQ:gamma=="hlg"?HLG:
            gamma=="unavailable" || gamma.empty()?Unknown:SDR;
        if (src==Unknown) return;
        const int peak=s.peak.load();
        const auto requested=s.failed?Standard:choose(s.mode,src,peak>0);
        const bool usePQ=requested==Native;
        const bool changed=s.source.exchange(src)!=src;
        if (s.target==requested && usePQ==appliedPQ && !changed) return;
        // Suppress presentation until all target properties agree.
        s.target=Switching;
        auto set=[&](const char* key,const char* value) {
            return mpv_set_property_string(mpv,key,value)>=0;
        };
        if (usePQ!=appliedPQ) {
            // Keep the full PQ domain. The final pass rolls off highlights once.
            if (usePQ && set("target-prim","bt.2020") &&
                set("target-trc","pq") && set("target-peak","10000")) {
                appliedPQ=true;
            } else {
                if (usePQ) s.failed=true;
                set("target-trc","auto");
                set("target-prim","auto");
                set("target-peak","auto");
                appliedPQ=false;
            }
        }
        s.target=s.failed?Standard:requested;
        PostMessageW(hwnd,WM_APP+3,0,0);
    }
};

using Microsoft::WRL::ComPtr;
// Windows HDR desktop composition uses linear scRGB, with 1.0 = 80 cd/m².
// Negative RGB components carry wide-gamut colors outside Rec.709.
class Pass {
    ComPtr<ID3D11VertexShader> vertex;
    ComPtr<ID3D11PixelShader> pq,expand,cinema;
    ComPtr<ID3D11ShaderResourceView> view;
    ComPtr<ID3D11RenderTargetView> destination;
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11Buffer> limits;
    int lastPeak=-1;
    static constexpr char code[]=R"(
cbuffer Limits : register(b0) { float peak; };
Texture2D<float4> video : register(t0);
float4 vertexMain(uint id:SV_VertexID):SV_Position {
    return float4(id==2?3:-1,id==1?3:-1,0,1);
}
float4 nativePQ(float4 pos:SV_Position):SV_Target {
    float3 v=saturate(video.Load(int3(pos.xy,0)).rgb);
    float3 p=pow(v,32.0/2523.0);
    float3 rgb=125*pow(max(p-3424.0/4096.0,0)/(2413.0/128-2392.0/128*p),16384.0/2610);
    const float3x3 transform=float3x3(1.660491,-0.587641,-0.072850,
        -0.124550,1.132900,-0.008350,-0.018151,-0.100579,1.118730);
    float y=dot(rgb,float3(.2627,.6780,.0593));
    float knee=.8*peak;
    float excess=max(y-knee,0);
    if (y>knee) rgb*=(knee+excess/(1+excess/(peak-knee)))/max(y,.00001);
    return float4(mul(transform,rgb),1);
}
float4 inverse(float4 pos:SV_Position):SV_Target {
    float3 v=saturate(video.Load(int3(pos.xy,0)).rgb);
    float3 rgb=pow(v,2.2);
    float y=dot(rgb,float3(.2126,.7152,.0722));
    // Preserve midtones. Limit synthetic highlights (including white text) to 300 nits.
    float t=saturate((y-.55)/.45);
    return float4(rgb*(2.0+1.75*t*t),1);
}
float4 cinematic(float4 pos:SV_Position):SV_Target {
    float3 rgb=pow(saturate(video.Load(int3(pos.xy,0)).rgb),2.2);
    float y=dot(rgb,float3(.2126,.7152,.0722));
    float contrast=.67+.55*smoothstep(.015,.32,y);
    float boost=smoothstep(.34,1.03,y);
    // With Windows HDR off, compress the preview's 640-nit highlights into SDR.
    float gain=2*contrast+((peak>0?min(peak*.64,8.0):8.0)-2.44)*boost*boost;
    float3 col=max(0,lerp(y.xxx,rgb,1.08))*gain;
    if (peak>0) return float4(min(col,peak),1);
    float3 mapped=min(col,1.35)*.41+.4465*(1-exp(-max(col-1.35,0)*.71));
    return float4(pow(saturate(mapped),1.0/2.2),1);
}
)";
    static ComPtr<ID3DBlob> compile(const char* entry,const char* model) {
        ComPtr<ID3DBlob> blob,errors;
        auto rc=D3DCompile(code,sizeof(code)-1,nullptr,nullptr,nullptr,entry,model,0,0,&blob,&errors);
        if (FAILED(rc) && errors) std::fprintf(stderr,"%s",static_cast<char*>(errors->GetBufferPointer()));
        video::checkDX(rc,"HDR shader");
        return blob;
    }
public:
    void release() {
        view.Reset(); destination.Reset(); texture.Reset();
    }
    void attach(ID3D11Device* device,ID3D11Texture2D* buffer) {
        if (!vertex) {
            D3D11_BUFFER_DESC bd{};
            bd.ByteWidth=16;
            bd.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
            video::checkDX(device->CreateBuffer(&bd,nullptr,&limits),"HDR limits");
            auto vs=compile("vertexMain","vs_4_0");
            auto a=compile("nativePQ","ps_4_0"), b=compile("inverse","ps_4_0");
            video::checkDX(device->CreatePixelShader(a->GetBufferPointer(),a->GetBufferSize(),nullptr,&pq),"PQ shader");
            video::checkDX(device->CreatePixelShader(b->GetBufferPointer(),b->GetBufferSize(),nullptr,&expand),"SDR shader");
            auto c=compile("cinematic","ps_4_0");
            video::checkDX(device->CreatePixelShader(c->GetBufferPointer(),c->GetBufferSize(),nullptr,&cinema),"Cinematic shader");
            video::checkDX(device->CreateVertexShader(vs->GetBufferPointer(),vs->GetBufferSize(),nullptr,&vertex),"HDR vertex");
        }
        D3D11_TEXTURE2D_DESC desc{};
        buffer->GetDesc(&desc);
        desc.Format=DXGI_FORMAT_R16G16B16A16_FLOAT;
        desc.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
        desc.MiscFlags=0;
        video::checkDX(device->CreateTexture2D(&desc,nullptr,&texture),"HDR video surface");
        video::checkDX(device->CreateShaderResourceView(texture.Get(),nullptr,&view),"HDR texture view");
        video::checkDX(device->CreateRenderTargetView(buffer,nullptr,&destination),"HDR output view");
    }
    ID3D11Texture2D* input() const { return texture.Get(); }
    void draw(ID3D11DeviceContext* dc,UINT w,UINT h,Output mode,int nits) {
        dc->ClearState();
        D3D11_VIEWPORT vp{0,0,float(w),float(h),0,1};
        if (lastPeak!=nits) {
            float values[4]={float(nits)/80,0,0,0};
            dc->UpdateSubresource(limits.Get(),0,nullptr,values,0,0);
            lastPeak=nits;
        }
        dc->PSSetConstantBuffers(0,1,limits.GetAddressOf());
        dc->RSSetViewports(1,&vp);
        dc->OMSetRenderTargets(1,destination.GetAddressOf(),nullptr);
        dc->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        dc->VSSetShader(vertex.Get(),nullptr,0);
        dc->PSSetShader(mode==Native?pq.Get():mode==Enhanced?expand.Get():cinema.Get(),nullptr,0);
        dc->PSSetShaderResources(0,1,view.GetAddressOf());
        dc->Draw(3,0);
        dc->ClearState();
    }
};
}
