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
    ComPtr<ID3D11PixelShader> pq,expand,cinema,meter,adapt;
    ComPtr<ID3D11ShaderResourceView> view;
    ComPtr<ID3D11RenderTargetView> destination;
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11Buffer> limits;
    struct Surface {
        ComPtr<ID3D11ShaderResourceView> read;
        ComPtr<ID3D11RenderTargetView> write;
        void create(ID3D11Device* device,UINT width,UINT height,DXGI_FORMAT format) {
            D3D11_TEXTURE2D_DESC d{};
            d.Width=width; d.Height=height; d.MipLevels=d.ArraySize=d.SampleDesc.Count=1;
            d.Format=format;
            d.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
            ComPtr<ID3D11Texture2D> t;
            video::checkDX(device->CreateTexture2D(&d,nullptr,&t),"Cinematic meter");
            video::checkDX(device->CreateShaderResourceView(t.Get(),nullptr,&read),"Meter input");
            video::checkDX(device->CreateRenderTargetView(t.Get(),nullptr,&write),"Meter output");
        }
    };
    Surface tiles,history[2];
    int current=0;
    int64_t previousTime=0;
    bool initialized=false;
    static constexpr char code[]=R"(
cbuffer Limits : register(b0) { float peak, blend, anime; float unused; };
Texture2D<float4> video : register(t0);
Texture2D<float4> exposure : register(t1);
Texture2D<float> tiles : register(t2);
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
float lum(float3 c) { return dot(c,float3(.2126,.7152,.0722)); }
// Meter the same reference curve used to set exposure in the preview.
float reference(float3 v) {
    float3 rgb=pow(saturate(v),2.2);
    float y=dot(rgb,float3(.2126,.7152,.0722));
    float contrast=.67+.55*smoothstep(.015,.32,y);
    float boost=smoothstep(.34,1.03,y);
    float gain=2*contrast+5.56*boost*boost;
    float3 col=max(0,lerp(y.xxx,rgb,1.08))*gain;
    float3 mapped=min(col,1.35)*.41+.4465*(1-exp(-max(col-1.35,0)*.71));
    return lum(pow(saturate(mapped),1.0/2.2));
}
// 64 x 36 samples, reduced in two small passes entirely on the GPU.
float measure(float4 pos:SV_Position):SV_Target {
    uint w,h; video.GetDimensions(w,h);
    float sum=0;
    [loop] for(int i=0;i<16;i++){
        float2 uv=(floor(pos.xy)*4+float2(i%4,i/4)+.5)/float2(64,36);
        sum+=reference(video.Load(int3(uv*float2(w,h),0)).rgb);
    }
    return sum/16;
}
float4 smoothExposure(float4 pos:SV_Position):SV_Target {
    float sum=0;
    [loop] for(int i=0;i<144;i++) sum+=tiles.Load(int3(i%16,i/16,0));
    float scene=sum/144;
    // Store filtered and raw levels, plus the pre-cut pair for one frame.
    // Apply cuts immediately. A flash is only identifiable on the return frame.
    if (blend>=1) return float4(scene,scene,0,-1);
    float4 prev=exposure.Load(int3(0,0,0));
    if (prev.w>=0 && abs(scene-prev.w)<.025)
        return float4(prev.z,scene,0,-1);
    if (abs(scene-prev.y)>.22)
        return float4(scene,scene,prev.x,prev.y);
    float rate=blend*.67*smoothstep(.003,.024,abs(scene-prev.x));
    return float4(lerp(prev.x,scene,rate),scene,0,-1);
}
float3 tex(int2 p,int2 limit) {
    return saturate(video.Load(int3(clamp(p,int2(0,0),limit),0)).rgb);
}
float4 cinematic(float4 pos:SV_Position):SV_Target {
    uint w,h; video.GetDimensions(w,h);
    int2 p=pos.xy, limit=int2(w,h)-1;
    float3 v=tex(p,limit);
    float y=lum(v), scene=exposure.Load(int3(0,0,0)).x;
    // Limit extra contrast at contours already sharpened by Anime4K.
    float3 neighbors=(tex(p+int2(1,0),limit)+tex(p-int2(1,0),limit)
                     +tex(p+int2(0,1),limit)+tex(p-int2(0,1),limit))*.25;
    float edge=abs(y-lum(neighbors));
    int radius=clamp(int(round(h/108.0)),2,16);
    float3 avg=0; float total=0;
    [unroll] for(int i=-1;i<=1;i++) [unroll] for(int j=-1;j<=1;j++){
        float3 n=tex(p+int2(i,j)*radius,limit);
        float weight=1-smoothstep(.08,.33,abs(lum(n)-y));
        avg+=n*weight; total+=weight;
    }
    avg/=total;
    // Deband smooth gradients only. Spatial dithering stays fixed during pause.
    float flat=(1-smoothstep(.001,.013,abs(y-lum(avg))))*(1-smoothstep(.002,.012,edge));
    float protect=anime*smoothstep(.01,.09,v.r-v.b)*(1-smoothstep(.04,.13,abs(v.g-lerp(v.b,v.r,.48))));
    v=lerp(v,avg,lerp(.28,.48,anime)*flat*(1-.6*protect));
    y=lum(v);
    float strength=1-smoothstep(.012,lerp(.095,.072,anime),edge);
    // Anime4K already sharpens at output size. Avoid doubling its edge contrast.
    float detail=(y-lum(avg))*lerp(.26,.16,anime)*strength*(1-.45*protect);
    // Keep shadow lift independent of negative exposure and roll off highlights.
    float adj=clamp((.44-scene)*.16,-.032,.045);
    float low=1-smoothstep(.10,.45,y);
    float t=y+detail+lerp(adj,max(.022,adj),low)*4*y*(1-y);
    t+=.024*sin(6.283185*t)*smoothstep(.01,.18,y);
    t=lerp(t,.72+(y-.72)*.82,smoothstep(.68,1,y));
    float sat=max(v.r,max(v.g,v.b))-min(v.r,min(v.g,v.b));
    float skin=smoothstep(.01,.10,v.r-v.b)*(1-smoothstep(.04,.15,abs(v.g-(.42*v.r+.58*v.b))))*smoothstep(.1,.4,y);
    t=lerp(t,y,skin*.44);
    float3 chroma=(v-y)*lerp(1.14-.18*smoothstep(.2,.78,sat)-.04*smoothstep(.65,.95,y),1.0,skin);
    // Protect warm midtones from the extra contrast and saturation, even
    // when Anime4K is off. Taper the lift before the white point.
    float warm=smoothstep(.008,.085,v.r-v.b)*(1-smoothstep(.025,.088,abs(v.g-lerp(v.b,v.r,.51))))
               *(1-smoothstep(.20,.34,sat))*smoothstep(.10,.35,y);
    float guard=max(warm,skin*.72);
    float mid=4*y*(1-y);
    float contrast=.125*(y-.38)*mid;
    float glow=.054*smoothstep(.37,.82,y)*(1-smoothstep(.80,.99,y));
    float depth=contrast+glow+.09*detail;
    t=saturate(t+depth*(1-.87*guard));
    chroma*=1+(.14-.19*smoothstep(.22,.65,sat))*mid*(1-guard);
    float k=min(1,min((1-t)/max(.001,max(chroma.r,max(chroma.g,chroma.b))),
                      t/max(.001,-min(chroma.r,min(chroma.g,chroma.b)))));
    float3 graded=saturate(t+chroma*k);
    if (peak>0) {
        float boost=smoothstep(.34,1.03,pow(t,2.2));
        float gain=2.44+(min(peak*.64,8.0)-2.44)*boost*boost;
        return float4(min(pow(graded,2.2)*gain,peak),1);
    }
    float noise=(frac(52.982*frac(dot(pos.xy,float2(.06711056,.00583715))))-.5)/255;
    return float4(saturate(graded+flat*noise),1);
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
    void resetExposure() { initialized=false; previousTime=0; }
    void release() {
        resetExposure();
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
    void prepareCinema(ID3D11Device* device) {
        if (cinema) return;
        auto create=[&](const char* name,ComPtr<ID3D11PixelShader>& shader) {
            auto blob=compile(name,"ps_4_0");
            video::checkDX(device->CreatePixelShader(blob->GetBufferPointer(),blob->GetBufferSize(),nullptr,&shader),name);
        };
        tiles.create(device,16,9,DXGI_FORMAT_R32_FLOAT);
        for (auto& surface:history) surface.create(device,1,1,DXGI_FORMAT_R32G32B32A32_FLOAT);
        create("measure",meter);
        create("smoothExposure",adapt);
        create("cinematic",cinema);
    }
    ID3D11Texture2D* input() const { return texture.Get(); }
    void draw(ID3D11DeviceContext* dc,UINT w,UINT h,Output mode,int nits,int64_t frameTime,bool sharpened) {
        dc->ClearState();
        // 0 means a UI redraw. Adapt at the same rate regardless of video FPS.
        const float seconds=std::clamp(float(frameTime-previousTime)*1e-9f,0.f,.1f);
        const float blend=initialized?1.f-std::exp(-2.4f*seconds):1.f;
        float values[4]={float(nits)/80,blend,sharpened?1.f:0.f,0};
        dc->UpdateSubresource(limits.Get(),0,nullptr,values,0,0);
        dc->PSSetConstantBuffers(0,1,limits.GetAddressOf());
        dc->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        dc->VSSetShader(vertex.Get(),nullptr,0);
        dc->PSSetShaderResources(0,1,view.GetAddressOf());
        auto render=[&](UINT width,UINT height,ID3D11RenderTargetView* target,ID3D11PixelShader* shader) {
            D3D11_VIEWPORT vp{0,0,float(width),float(height),0,1};
            dc->RSSetViewports(1,&vp);
            dc->OMSetRenderTargets(1,&target,nullptr);
            dc->PSSetShader(shader,nullptr,0);
            dc->Draw(3,0);
        };
        const bool cinematic=mode==CinemaHDR || mode==CinemaSDR;
        if (cinematic && (!initialized || (frameTime && previousTime!=frameTime))) {
            render(16,9,tiles.write.Get(),meter.Get());
            dc->OMSetRenderTargets(0,nullptr,nullptr);
            dc->PSSetShaderResources(2,1,tiles.read.GetAddressOf());
            if (initialized) dc->PSSetShaderResources(1,1,history[current].read.GetAddressOf());
            current^=1;
            render(1,1,history[current].write.Get(),adapt.Get());
            dc->OMSetRenderTargets(0,nullptr,nullptr);
            initialized=true;
            previousTime=frameTime;
        }
        if (cinematic) dc->PSSetShaderResources(1,1,history[current].read.GetAddressOf());
        render(w,h,destination.Get(),mode==Native?pq.Get():mode==Enhanced?expand.Get():cinema.Get());
        dc->ClearState();
    }
};
}
