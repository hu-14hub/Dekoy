#pragma once
#include <initguid.h>
#include <d2d1effects.h>
#include <cguid.h>
#include <d2d1_1.h>
#include <dwrite_3.h>
#include <filesystem>
#include <map>
#include <windowsx.h>

namespace ui {
using Microsoft::WRL::ComPtr;
using namespace D2D1;
using Rect = D2D1_RECT_F;
using video::checkDX;

inline Rect center(float x, float y, float w, float h) {
    return RectF(x-w/2,y-h/2,x+w/2,y+h/2);
}
inline std::wstring timestamp(double seconds) {
    int t = std::max(0,static_cast<int>(seconds));
    wchar_t buf[40];
    if (t >= 3600) swprintf(buf,40,L"%d:%02d:%02d",t/3600,t/60%60,t%60);
    else swprintf(buf,40,L"%02d:%02d",t/60,t%60);
    return buf;
}

class Canvas {
    ComPtr<ID2D1Device> graphics;
    ComPtr<ID2D1DeviceContext> dc;
    ComPtr<ID2D1SolidColorBrush> brush;
    ComPtr<ID2D1Bitmap1> target, backdrop;
    ComPtr<ID2D1Effect> blur;
    ComPtr<ID2D1ImageBrush> frost;
    ComPtr<ID2D1LinearGradientBrush> fade;
    ComPtr<IDWriteFactory> fonts;
    ComPtr<IDWriteTextFormat> previewFont;
    std::wstring previewFace;
    int previewSize=0;
    bool previewRTL=false;
    ComPtr<IDWriteFontCollection1> uiFonts;
    std::map<int,ComPtr<IDWriteTextFormat>> styles;

    // Private collection shared by all text styles. Never install a system font.
    void loadTypeface() {
        wchar_t exe[32768];
        const DWORD length=GetModuleFileNameW(nullptr,exe,32768);
        if (!length || length>=32768) return;
        const auto path=std::filesystem::path(exe).parent_path()/L"Manrope.ttf";
        ComPtr<IDWriteFactory5> factory;
        ComPtr<IDWriteFontFile> file;
        ComPtr<IDWriteFontSetBuilder1> builder;
        ComPtr<IDWriteFontSet> set;
        ComPtr<IDWriteFontCollection1> collection;
        UINT32 index=0;
        BOOL found=FALSE;
        if (SUCCEEDED(fonts.As(&factory)) &&
            SUCCEEDED(fonts->CreateFontFileReference(path.c_str(),nullptr,&file)) &&
            SUCCEEDED(factory->CreateFontSetBuilder(&builder)) &&
            SUCCEEDED(builder->AddFontFile(file.Get())) &&
            SUCCEEDED(builder->CreateFontSet(&set)) &&
            SUCCEEDED(factory->CreateFontCollectionFromFontSet(set.Get(),&collection)) &&
            SUCCEEDED(collection->FindFamilyName(L"Manrope",&index,&found)) && found)
            uiFonts=collection;
    }
    float alpha = 1;

    ID2D1Brush* ink(float opacity, UINT color) {
        brush->SetColor(ColorF(color,alpha*opacity));
        return brush.Get();
    }
public:
    void detach() {
        if (dc) dc->SetTarget(nullptr);
        target.Reset();
        frost.Reset();
        blur.Reset();
        backdrop.Reset();
    }
    void reset() {
        detach();
        brush.Reset();
        fade.Reset();
        dc.Reset();
        graphics.Reset();
    }
    void attach(ID3D11Texture2D* buffer) {
        ComPtr<IDXGISurface> surface;
        checkDX(buffer->QueryInterface(IID_PPV_ARGS(surface.GetAddressOf())), "Overlay surface");
        if (!dc) {
            ComPtr<IDXGIDevice> device;
            checkDX(surface->GetDevice(IID_PPV_ARGS(device.GetAddressOf())), "Overlay device");
            ComPtr<ID2D1Factory1> factory;
            checkDX(D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED,factory.GetAddressOf()),"Direct2D");
            checkDX(factory->CreateDevice(device.Get(),&graphics),"Overlay device");
            checkDX(graphics->CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE,&dc),"Overlay context");
            checkDX(dc->CreateSolidColorBrush(ColorF(0xffffff),&brush),"Overlay brush");
            if (!fonts) {
                checkDX(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED,__uuidof(IDWriteFactory),
                    reinterpret_cast<IUnknown**>(fonts.GetAddressOf())),"DirectWrite");
                loadTypeface();
#ifdef DEKOY_UI_TEST
                if (!uiFonts) throw std::runtime_error("Manrope unavailable");
#endif
            }
            dc->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            D2D1_GRADIENT_STOP stops[] = {{0,ColorF(0,0.f)},{0.45f,ColorF(0,0.34f)},{1,ColorF(0,0.86f)}};
            ComPtr<ID2D1GradientStopCollection> collection;
            checkDX(dc->CreateGradientStopCollection(stops,3,&collection),"Gradient stops");
            checkDX(dc->CreateLinearGradientBrush(LinearGradientBrushProperties(Point2F(),Point2F(0,1)),
                                                   collection.Get(),&fade),"Overlay gradient");
        }
        D3D11_TEXTURE2D_DESC desc{};
        buffer->GetDesc(&desc);
        auto props = BitmapProperties1(D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
            PixelFormat(desc.Format,D2D1_ALPHA_MODE_IGNORE),96,96);
        checkDX(dc->CreateBitmapFromDxgiSurface(surface.Get(),&props,&target),"Overlay target");
        dc->SetTarget(target.Get());
        dc->SetDpi(96,96);
    }
    // Capture just the panel before BeginDraw. All copies and filtering stay on the GPU.
    bool prepareGlass(Rect panel,float scale) {
        auto area=RectU(UINT(panel.left*scale),UINT(panel.top*scale),
                        UINT(std::ceil(panel.right*scale)),UINT(std::ceil(panel.bottom*scale)));
        auto size=SizeU(area.right-area.left,area.bottom-area.top);
        if (!frost || backdrop->GetPixelSize().width!=size.width || backdrop->GetPixelSize().height!=size.height) {
            frost.Reset();
            blur.Reset();
            backdrop.Reset();
            auto props=BitmapProperties1(D2D1_BITMAP_OPTIONS_NONE,target->GetPixelFormat(),96,96);
            if (FAILED(dc->CreateBitmap(size,nullptr,0,&props,&backdrop)) ||
                FAILED(dc->CreateEffect(CLSID_D2D1GaussianBlur,&blur))) return false;
            blur->SetInput(0,backdrop.Get());
            blur->SetValue(D2D1_GAUSSIANBLUR_PROP_BORDER_MODE,D2D1_BORDER_MODE_HARD);
            ComPtr<ID2D1Image> output;
            blur->GetOutput(&output);
            auto region=ImageBrushProperties(RectF(0,0,float(size.width),float(size.height)));
            if (FAILED(dc->CreateImageBrush(output.Get(),&region,nullptr,&frost))) return false;
        }
        if (FAILED(backdrop->CopyFromBitmap(nullptr,target.Get(),&area))) return false;
        blur->SetInput(0,backdrop.Get(),TRUE);
        blur->SetValue(D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION,10.f*scale);
        frost->SetTransform(Matrix3x2F::Scale(1/scale,1/scale)*Matrix3x2F::Translation(panel.left,panel.top));
        return true;
    }
    void glass(Rect panel,bool ready) {
        auto shape=RoundedRect(panel,23,23);
        if (ready) dc->FillRoundedRectangle(shape,frost.Get());
        box(panel,23,ready?.72f:.97f,0x17182d);
        fade->SetStartPoint(Point2F(0,panel.bottom));
        fade->SetEndPoint(Point2F(0,panel.top));
        fade->SetOpacity(.24f);
        dc->FillRoundedRectangle(shape,fade.Get());
        border(panel,23,.26f);
    }
    void begin(float scale, float opacity, float w, float h,bool shadeVideo=true) {
        alpha = opacity;
        dc->BeginDraw();
        dc->SetTransform(Matrix3x2F::Scale(scale,scale));
        auto shade = [&](float from,float to,float a) {
            fade->SetOpacity(a*alpha);
            fade->SetStartPoint(Point2F(0,from));
            fade->SetEndPoint(Point2F(0,to));
            dc->FillRectangle(RectF(0,std::min(from,to),w,std::max(from,to)),fade.Get());
        };
        if (!shadeVideo) return;
        shade(std::min(170.f,h*.4f),0,.83f);
        shade(std::max(0.f,h-270),h,1);
    }
    void end() {
        HRESULT result=dc->EndDraw();
        if (result==D2DERR_RECREATE_TARGET) throw video::DeviceLost("Overlay device lost");
        checkDX(result,"Draw overlay");
    }
    void box(Rect r,float radius,float opacity=1,UINT color=0xffffff) {
        dc->FillRoundedRectangle(RoundedRect(r,radius,radius),ink(opacity,color));
    }
    void border(Rect r,float radius,float a=1,float weight=1) {
        dc->DrawRoundedRectangle(RoundedRect(r,radius,radius),ink(a,0xffffff),weight);
    }
    void line(float x,float y,float x2,float y2,float thickness=2,float a=1) {
        dc->DrawLine(Point2F(x,y),Point2F(x2,y2),ink(a,0xffffff),thickness);
    }
    void text(const std::wstring& value,Rect r,int size,bool left=false,float opacity=1,
              bool glyph=false,UINT color=0xffffff) {
        auto& format=styles[glyph?-size:size];
        if (!format) {
            checkDX(fonts->CreateTextFormat(glyph?L"Segoe MDL2 Assets":(uiFonts?L"Manrope":L"Segoe UI"),
                glyph?nullptr:uiFonts.Get(),
                glyph?DWRITE_FONT_WEIGHT_NORMAL:DWRITE_FONT_WEIGHT_SEMI_BOLD,
                DWRITE_FONT_STYLE_NORMAL,DWRITE_FONT_STRETCH_NORMAL,float(size),L"en-us",&format),"Overlay font");
            format->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            format->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
            ComPtr<IDWriteInlineObject> ellipsis;
            fonts->CreateEllipsisTrimmingSign(format.Get(),&ellipsis);
            DWRITE_TRIMMING trim{DWRITE_TRIMMING_GRANULARITY_CHARACTER,0,0};
            format->SetTrimming(&trim,ellipsis.Get());
        }
        format->SetTextAlignment(left?DWRITE_TEXT_ALIGNMENT_LEADING:DWRITE_TEXT_ALIGNMENT_CENTER);
        dc->DrawText(value.c_str(),UINT(value.size()),format.Get(),r,ink(opacity,color),D2D1_DRAW_TEXT_OPTIONS_CLIP);
    }
    // A scaled sample, independent of the playback clock and authored ASS tags.
    void subtitle(std::wstring sample,Rect area,const std::wstring& face,int size,
                  UINT color,float outline,bool background,int position) {
        for (auto& ch:sample) if (ch==L'\n' || ch==L'\r') ch=L' ';
        bool rtl=false;
        for (auto ch:sample) {
            if (ch>=0x0590 && ch<=0x08ff) { rtl=true; break; }
            if ((ch>=L'A' && ch<=L'Z') || (ch>=L'a' && ch<=L'z')) break;
        }
        if (!previewFont || face!=previewFace || size!=previewSize || rtl!=previewRTL) {
            checkDX(fonts->CreateTextFormat(face.c_str(),nullptr,DWRITE_FONT_WEIGHT_NORMAL,
                DWRITE_FONT_STYLE_NORMAL,DWRITE_FONT_STRETCH_NORMAL,size*.46f,
                rtl?L"ar":L"en-us",previewFont.ReleaseAndGetAddressOf()),"Subtitle preview");
            previewFace=face;
            previewSize=size;
            previewRTL=rtl;
            previewFont->SetReadingDirection(rtl?DWRITE_READING_DIRECTION_RIGHT_TO_LEFT:
                                                 DWRITE_READING_DIRECTION_LEFT_TO_RIGHT);
            previewFont->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
            previewFont->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
            previewFont->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            ComPtr<IDWriteInlineObject> dots;
            fonts->CreateEllipsisTrimmingSign(previewFont.Get(),&dots);
            DWRITE_TRIMMING trim{DWRITE_TRIMMING_GRANULARITY_CHARACTER,0,0};
            previewFont->SetTrimming(&trim,dots.Get());
        }
        float y=area.top+18+(area.bottom-area.top-36)*(position-25)/75.f;
        if (background) box(RectF(area.left,y-17,area.right,y+17),5,.72f,0);
        auto draw=[&](float x,float dy,UINT rgb) {
            dc->DrawText(sample.data(),UINT(sample.size()),previewFont.Get(),
                RectF(area.left+x,y-18+dy,area.right+x,y+18+dy),ink(1,rgb),D2D1_DRAW_TEXT_OPTIONS_CLIP);
        };
        if (outline>0) {
            float d=outline*.46f;
            for (int x=-1;x<=1;++x) for (int j=-1;j<=1;++j)
                if (x || j) draw(x*d,j*d,0);
        }
        draw(0,0,color);
    }
    void icon(wchar_t glyph,float x,float y,int size,UINT color=0xffffff) {
        text(std::wstring(1,glyph),center(x,y,size+10,size+10),size,false,1,true,color);
    }
};
} // namespace ui
