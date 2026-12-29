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
    else swprintf(buf,40,L"%d:%02d",t/60,t%60);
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
        const auto path=std::filesystem::path(exe).parent_path()/L"Nunito.ttf";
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
            SUCCEEDED(collection->FindFamilyName(L"Nunito",&index,&found)) && found)
            uiFonts=collection;
    }
    float alpha = 1;

    ID2D1Brush* ink(float opacity, UINT color) {
        brush->SetColor(ColorF(color==0xffffff?foreground:color,alpha*opacity));
        return brush.Get();
    }
public:
    UINT foreground=0xffffff;
    void detach() {
        if (dc) dc->SetTarget(nullptr);
        target.Reset();
        frost.Reset();
        blur.Reset();
        backdrop.Reset();
    }
    void reset() {
        detach();
        paths.clear();
        rounded.Reset();
        logoPath.Reset();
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
                if (!uiFonts) throw std::runtime_error("Nunito unavailable");
#endif
            }
            dc->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            D2D1_GRADIENT_STOP stops[] = {
                {0,ColorF(0x050510,206/255.f)}, {.29f,ColorF(0x050510,0.f)},
                {.48f,ColorF(0x070613,24/255.f)}, {.63f,ColorF(0x030309,0.f)},
                {1,ColorF(0x030309,234/255.f)}
            };
            ComPtr<ID2D1GradientStopCollection> collection;
            checkDX(dc->CreateGradientStopCollection(stops,UINT(std::size(stops)),&collection),"Gradient stops");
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
        constexpr float radius=14;
        if (ready) dc->FillRoundedRectangle(RoundedRect(panel,radius,radius),frost.Get());
        box(panel,radius,ready?.96f:1.f,0x111116);
        border(panel,radius,.13f);
    }
    void begin(float scale, float opacity, float w, float h,bool shadeVideo=true) {
        alpha = opacity;
        dc->BeginDraw();
        dc->SetTransform(Matrix3x2F::Scale(scale,scale));
        if (!shadeVideo) return;
        fade->SetOpacity(alpha);
        fade->SetStartPoint(Point2F(0,0));
        fade->SetEndPoint(Point2F(0,h));
        dc->FillRectangle(RectF(0,0,w,h),fade.Get());
    }
    void end() {
        HRESULT result=dc->EndDraw();
        if (result==D2DERR_RECREATE_TARGET) throw video::DeviceLost("Overlay device lost");
        checkDX(result,"Draw overlay");
    }
    ComPtr<ID2D1PathGeometry> logoPath;
    // Cinema preview icons use a 24-unit view box. Cache paths until device reset.
    enum class Symbol { Play, Previous, Jump, Speaker, Muted, Expand, Restore, Sun, Sparkle, CC, Close, Stats, Audio };
    std::map<Symbol,ComPtr<ID2D1PathGeometry>> paths;
    ComPtr<ID2D1StrokeStyle> rounded;
    void symbol(Symbol id,float x,float y,float size,bool flip=false) {
        auto& geom=paths[id];
        bool solid=id==Symbol::Play || id==Symbol::Previous;
        if (!geom) {
            ComPtr<ID2D1Factory> factory;
            dc->GetFactory(&factory);
            if (!rounded) {
                constexpr auto cap=D2D1_CAP_STYLE_ROUND;
                checkDX(factory->CreateStrokeStyle(StrokeStyleProperties(cap,cap,cap,D2D1_LINE_JOIN_ROUND),
                    nullptr,0,&rounded),"Cinema stroke");
            }
            checkDX(factory->CreatePathGeometry(&geom),"Cinema icon");
            ComPtr<ID2D1GeometrySink> p;
            checkDX(geom->Open(&p),"Cinema path");
            auto move=[&](float a,float b){ p->BeginFigure({a,b},solid?D2D1_FIGURE_BEGIN_FILLED:D2D1_FIGURE_BEGIN_HOLLOW); };
            auto line=[&](float a,float b){ p->AddLine({a,b}); };
            auto curve=[&](float a,float b,float c,float d){ p->AddQuadraticBezier({{a,b},{c,d}}); };
            auto end=[&](bool close=false){ p->EndFigure(close?D2D1_FIGURE_END_CLOSED:D2D1_FIGURE_END_OPEN); };
            auto stroke=[&](float a,float b,float c,float d){ move(a,b);line(c,d);end(); };
            switch(id) {
            case Symbol::Play:
                move(5,4);curve(5,1,8,3);line(21,11);curve(23,12,21,13);line(8,21);curve(5,23,5,20);end(true);break;
            case Symbol::Previous:
                move(4,5);line(6.5f,5);line(6.5f,19);line(4,19);end(true);
                move(19,5);curve(19,3,17,5);line(7,12);line(17,19);curve(19,20,19,18);end(true);break;
            case Symbol::Jump:
                move(4,9);p->AddArc({{3.5f,15},{9,9},0,D2D1_SWEEP_DIRECTION_CLOCKWISE,D2D1_ARC_SIZE_LARGE});end();
                move(4,4);line(4,9);line(9,9);end();break;
            case Symbol::Speaker: case Symbol::Muted:
                move(3,9);line(7,9);line(12,5);line(12,19);line(7,15);line(3,15);end(true);
                if (id==Symbol::Muted) { stroke(16,9,22,15);stroke(16,15,22,9); }
                else { move(16,9);curve(19,12,16,15);end();move(19,5);curve(26,12,19,19);end(); }
                break;
            case Symbol::Expand: case Symbol::Restore:
                for(int a:{-1,1}) for(int b:{-1,1}) {
                    move(12+a*9,12+b*3);line(12+a*(id==Symbol::Expand?9:3),12+b*(id==Symbol::Expand?9:3));
                    line(12+a*3,12+b*9);end();
                }
                break;
            case Symbol::Sun:
                move(8,12);for(float v:{16.f,8.f}) p->AddArc({{v,12},{4,4},0,D2D1_SWEEP_DIRECTION_CLOCKWISE,D2D1_ARC_SIZE_SMALL});
                end(true);
                for(int a:{-1,1}) {
                    stroke(12,12+a*10,12,12+a*8);stroke(12+a*10,12,12+a*8,12);
                    for(int b:{-1,1}) stroke(12+a*7,12+b*7,12+a*5.5f,12+b*5.5f);
                }
                break;
            case Symbol::Sparkle:
                move(10,3);curve(10,12,1,12);curve(10,12,10,21);curve(10,12,19,12);curve(10,12,10,3);end(true);
                stroke(19,2,19,8);stroke(16,5,22,5);break;
            case Symbol::CC:
                for(float a:{10.f,18.f}) {
                    move(a,10);p->AddArc({{a,14},{2.6f,3},0,D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE,D2D1_ARC_SIZE_LARGE});end();
                }
                break;
            case Symbol::Close: stroke(5,5,19,19);stroke(5,19,19,5);break;
            case Symbol::Stats: stroke(3,19,3,14);stroke(9,19,9,5);stroke(15,19,15,9);stroke(21,19,21,3);break;
            case Symbol::Audio:
                for(int i=-2;i<=2;++i) { float h=i==0?10:i%2?7:4;stroke(12+i*5,12-h,12+i*5,12+h); }
                break;
            }
            checkDX(p->Close(),"Cinema icon path");
        }
        auto old=Matrix3x2F::Identity();
        dc->GetTransform(&old);
        dc->SetTransform(Matrix3x2F::Translation(-12,-12)*Matrix3x2F::Scale((flip?-size:size)/24,size/24)
                         *Matrix3x2F::Translation(x,y)*old);
        if (solid) dc->FillGeometry(geom.Get(),ink(1,foreground));
        else dc->DrawGeometry(geom.Get(),ink(1,foreground),id==Symbol::Close?2.2f:1.8f,rounded.Get());
        dc->SetTransform(old);
    }
    void logo(float x,float y) {
        auto old=Matrix3x2F::Identity();
        dc->GetTransform(&old);
        dc->SetTransform(Matrix3x2F::Scale(1.21875f,1.21875f)*Matrix3x2F::Translation(x,y)*old);
        if (!logoPath) createLogo();
        dc->FillGeometry(logoPath.Get(),ink(1,0xffffff));
        dc->SetTransform(old);
    }
    void createLogo() {
        ComPtr<ID2D1Factory> factory;
        dc->GetFactory(&factory);
        checkDX(factory->CreatePathGeometry(&logoPath),"Player logo");
        ComPtr<ID2D1GeometrySink> sink;
        checkDX(logoPath->Open(&sink),"Player logo path");
        sink->SetFillMode(D2D1_FILL_MODE_WINDING);
        sink->BeginFigure({0,2},D2D1_FIGURE_BEGIN_FILLED);
        sink->AddQuadraticBezier({{16,7.4f},{32,2}});
        sink->AddLine({28.6f,7});
        sink->AddQuadraticBezier({{16,10.2f},{3.4f,7}});
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        auto shape=[&](std::initializer_list<D2D1_POINT_2F> points) {
            sink->BeginFigure(*points.begin(),D2D1_FIGURE_BEGIN_FILLED);
            sink->AddLines(points.begin()+1,UINT(points.size()-1));
            sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        };
        shape({{6.8f,6},{10.8f,6},{9.1f,27},{3.5f,30},{6,15},{3.8f,15},{2,12},{6.25f,12}});
        shape({{21.2f,6},{25.2f,6},{25.75f,12},{30,12},{28.2f,15},{26,15},{28.5f,30},{22.9f,27}});
        shape({{7,12},{25,12},{25,15},{7,15}});
        shape({{12.6f,17.8f},{20.5f,22.3f},{12.6f,26.8f}});
        checkDX(sink->Close(),"Player logo geometry");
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
              bool glyph=false,UINT color=0xffffff,bool right=false) {
        auto& format=styles[glyph?-size:size];
        if (!format) {
            checkDX(fonts->CreateTextFormat(glyph?L"Segoe MDL2 Assets":(uiFonts?L"Nunito":L"Segoe UI"),
                glyph?nullptr:uiFonts.Get(),
                glyph?DWRITE_FONT_WEIGHT_NORMAL:(size>=23?DWRITE_FONT_WEIGHT_BLACK:DWRITE_FONT_WEIGHT_BOLD),
                DWRITE_FONT_STYLE_NORMAL,DWRITE_FONT_STRETCH_NORMAL,float(size),L"en-us",&format),"Overlay font");
            format->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            format->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
            ComPtr<IDWriteInlineObject> ellipsis;
            fonts->CreateEllipsisTrimmingSign(format.Get(),&ellipsis);
            DWRITE_TRIMMING trim{DWRITE_TRIMMING_GRANULARITY_CHARACTER,0,0};
            format->SetTrimming(&trim,ellipsis.Get());
        }
        format->SetTextAlignment(left?DWRITE_TEXT_ALIGNMENT_LEADING:
                                 right?DWRITE_TEXT_ALIGNMENT_TRAILING:DWRITE_TEXT_ALIGNMENT_CENTER);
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
