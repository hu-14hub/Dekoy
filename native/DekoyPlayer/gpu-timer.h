#pragma once
#include <d3d11.h>
#include <wrl/client.h>

namespace video {
// At most one sample in flight. Never wait on the device for telemetry.
class GpuTimer {
    using Query=Microsoft::WRL::ComPtr<ID3D11Query>;
    Query frequency, start, finish;
    bool pending=false, unsupported=false;
public:
    unsigned poll(ID3D11DeviceContext* context) {
        if (!pending) return 0;
        D3D11_QUERY_DATA_TIMESTAMP_DISJOINT clock{};
        UINT64 a=0,b=0;
        auto read=[&](Query& q,auto& out) {
            HRESULT hr=context->GetData(q.Get(),&out,sizeof(out),D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if (FAILED(hr)) { unsupported=true; pending=false; }
            return hr==S_OK;
        };
        if (!read(frequency,clock) || !read(start,a) || !read(finish,b)) return 0;
        pending=false;
        if (clock.Disjoint || !clock.Frequency || b<=a) return 0;
        double us=1e6*double(b-a)/clock.Frequency;
        return us<1e7 ? static_cast<unsigned>(us+0.5) : 0;
    }
    bool begin(ID3D11Device* device,ID3D11DeviceContext* context) {
        if (unsupported || pending) return false;
        if (!frequency) {
            D3D11_QUERY_DESC ticks{D3D11_QUERY_TIMESTAMP,0}, rate{D3D11_QUERY_TIMESTAMP_DISJOINT,0};
            if (FAILED(device->CreateQuery(&rate,&frequency)) ||
                FAILED(device->CreateQuery(&ticks,&start)) || FAILED(device->CreateQuery(&ticks,&finish))) {
                unsupported=true;
                return false;
            }
        }
        context->Begin(frequency.Get());
        context->End(start.Get());
        return true;
    }
    void end(ID3D11DeviceContext* context) {
        context->End(finish.Get());
        context->End(frequency.Get());
        pending=true;
    }
};
}
