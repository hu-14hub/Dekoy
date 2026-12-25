#pragma once
#include <array>
#include <fstream>
#include <sstream>
#include <commdlg.h>

namespace ui {
struct Language {
    const wchar_t* name;
    const char* codes;
};
inline constexpr Language languages[]={
    {L"Automatic",""},{L"English","eng,en"},{L"Japanese","jpn,ja"},{L"Arabic","ara,ar"},
    {L"Spanish","spa,es"},{L"Portuguese","por,pt"},{L"French","fra,fre,fr"},
    {L"German","deu,ger,de"},{L"Italian","ita,it"},{L"Chinese","zho,chi,zh"},
    {L"Korean","kor,ko"},{L"Russian","rus,ru"},{L"Hindi","hin,hi"},{L"Turkish","tur,tr"},
    {L"Indonesian","ind,id"},{L"Thai","tha,th"},{L"Vietnamese","vie,vi"},
    {L"Dutch","nld,dut,nl"},{L"Polish","pol,pl"},{L"Persian","fas,per,fa"}
};
inline int languageIndex(std::string code) {
    code=code.substr(0,code.find_first_of("-_"));
    for (auto& ch:code) ch=char(std::tolower(static_cast<unsigned char>(ch)));
    if (code.size()<2 || code.size()>3) return 0;
    for (size_t i=1;i<std::size(languages);++i)
        if ((","+std::string(languages[i].codes)+",").find(","+code+",")!=std::string::npos) return int(i);
    return 0;
}

// Track metadata only. Never infer a language from the script alone.
inline std::wstring subtitleWords(std::wstring title) {
    std::wstring words=L" ";
    for (auto c:title) {
        if (c>=L'A' && c<=L'Z') c+=L'a'-L'A';
        if ((c>=0x064b && c<=0x065f) || c==0x0640) continue; // diacritics and tatweel
        if ((c>=L'a' && c<=L'z') || (c>=L'0' && c<=L'9') ||
            (c>=0x0621 && c<=0x064a)) words+=c;
        else if (words.back()!=L' ') words+=L' ';
    }
    if (words.back()!=L' ') words+=L' ';
    return words;
}
inline bool arabicTrack(const std::string& code,const std::wstring& words) {
    if (languageIndex(code)==languageIndex("ar")) return true;
    auto tag=subtitleWords(std::wstring(code.begin(),code.end()));
    if (tag==L" arabic ") return true;
    if (tag!=L" " && tag!=L" und " && tag!=L" unknown " && tag!=L" unavailable " && tag!=L" mul ") return false;
    for (auto marker:{L" arabic ",L" العربية ",L" عربي ",L" عربية ",L" العربى ",L" عربيه ",L" بالعربية ",L" ara ",L" ar "})
        if (words.find(marker)!=std::wstring::npos) return true;
    return false;
}
inline int arabicPriority(const std::wstring& words,bool forced,bool isDefault,bool automatic) {
    auto has=[&](const wchar_t* term){return words.find(term)!=std::wstring::npos;};
    bool full=has(L" full ") || has(L" dialogue ") || has(L" كاملة ") || has(L" كامل ");
    bool partial=forced || has(L" forced ") || has(L" commentary ") ||
        (!full && (has(L" signs ") || has(L" songs ") || has(L" لافتات ") || has(L" أغاني ")));
    if (partial) return automatic?0:1;
    return 10 + (full?4:0) + (isDefault?1:0);
}

// Inspect a bounded, read-only sample of a user-selected subtitle. MPV
// still handles the file itself, including timing, styles and rendering.
inline bool importedArabic(const std::filesystem::path& path) {
    auto name=subtitleWords(path.stem().wstring());
    if (!arabicPriority(name,false,false,true)) return false;
    const bool tagged=arabicTrack("",name);
    for (auto tag:{L" fa ",L" fas ",L" per ",L" persian ",L" farsi ",L" ur ",L" urd ",L" urdu "})
        if (name.find(tag)!=std::wstring::npos) return false;
    std::ifstream file(path,std::ios::binary);
    std::string bytes(65536,0);
    file.read(bytes.data(),bytes.size());
    bytes.resize(file.gcount());
    if (bytes.empty()) return false;
    std::wstring text;
    if (bytes.starts_with("\xff\xfe") || bytes.starts_with("\xfe\xff")) {
        bool little=bytes[0]=='\xff';
        for (size_t i=2;i+1<bytes.size();i+=2)
            text+=wchar_t((unsigned char)bytes[i+little]*256+(unsigned char)bytes[i+!little]);
    } else {
        text.resize(bytes.size());
        int n=MultiByteToWideChar(CP_UTF8,0,bytes.data(),int(bytes.size()),text.data(),int(text.size()));
        text.resize(n);
    }
    auto ext=path.extension().wstring();
    bool styled=!_wcsicmp(ext.c_str(),L".ass") || !_wcsicmp(ext.c_str(),L".ssa");
    int letters=0,distinctive=0,hints=0,other=0;
    std::wistringstream lines(text);
    std::wstring line;
    bool cue=false;
    while (std::getline(lines,line)) {
        if (styled) {
            if (_wcsnicmp(line.c_str(),L"Dialogue:",9)) continue;
            size_t pos=0;
            for (int i=0;i<9;++i) {
                pos=line.find(L',',pos);
                if (pos==std::wstring::npos) break;
                ++pos;
            }
            if (pos==std::wstring::npos) continue;
            line.erase(0,pos);
        } else {
            if (line.find(L"-->")!=std::wstring::npos) { cue=true; continue; }
            if (line.find_first_not_of(L" \t\r")==std::wstring::npos) cue=false;
            if (!cue) continue;
        }
        // Ignore style overrides and markup when evaluating the dialogue.
        wchar_t closing=0;
        for (auto& c:line) {
            if (!closing && (c==L'{' || c==L'<')) closing=c==L'{'?L'}':L'>';
            if (closing) {
                if (c==closing) closing=0;
                c=L' ';
                continue;
            }
            if ((c>=0x621 && c<=0x63a) || (c>=0x641 && c<=0x64a)) ++letters;
            if (c==0x629 || c==0x649 || c==0x623 || c==0x625) ++distinctive;
            if (c==0x6cc || c==0x6a9 || c==0x67e || c==0x6af || c==0x6ba || c==0x6d2) ++other;
        }
        auto words=subtitleWords(line);
        for (auto word:{L" \u0645\u0631\u062d\u0628\u0627 ",L" \u0647\u0630\u0627 ",L" \u0641\u064a ",L" \u0645\u0627\u0630\u0627 ",L" \u0644\u0627 ",L" \u0647\u0644 ",L" \u0639\u0644\u0649 "})
            if (words.find(word)!=std::wstring::npos) ++hints;
    }
    if (other>=3 && other>distinctive) return false;
    return (tagged && letters>=3) || (letters>=10 && hints+distinctive>=2);
}

struct SubtitlePrefs {
    enum Row { LanguageRow, Delay, AutoSync, Size, Font, Color, Outline, Background, Position, Override, Reset, RowCount };
    struct Setting {
        const wchar_t* label;
        const char* property;
        std::vector<std::pair<const wchar_t*,const char*>> options;
    };
    static inline const Setting settings[]={
        {L"Preferred language","",{}},{L"Sync","",{}},
        {L"AutoSync","",{{L"Automatic","0"},{L"Offset only","1"},{L"Off","2"}}},
        {L"Text size","sub-font-size",{{L"Medium","38"},{L"Large","46"},{L"Extra large","56"},{L"Small","30"}}},
        {L"Font","sub-font",{{L"Segoe UI","Segoe UI"},{L"Arial","Arial"},{L"Georgia","Georgia"},{L"Consolas","Consolas"}}},
        {L"Text color","sub-color",{{L"White","#FFFFFF"},{L"Yellow","#FFDE58"},{L"Cyan","#96F5FF"},{L"Ivory","#FFF1D0"}}},
        {L"Outline","sub-outline-size",{{L"Medium","2"},{L"Heavy","3.5"},{L"None","0"},{L"Thin","1"}}},
        {L"Background","sub-border-style",{{L"None","outline-and-shadow"},{L"Dark","background-box"}}},
        {L"Position","sub-pos",{{L"Bottom","100"},{L"Raised","89"},{L"Middle","60"},{L"High","25"}}},
        {L"ASS / SSA styles","sub-ass-override",{{L"Original","no"},{L"Custom","strip"}}},
        {L"Reset appearance & sync","",{}}
    };
    std::array<int,RowCount> value{};
    std::filesystem::path ini;

    static std::filesystem::path location() {
        wchar_t folder[32768];
        DWORD n=GetEnvironmentVariableW(L"LOCALAPPDATA",folder,std::size(folder));
        if (!n || n>=std::size(folder)) return {};
        return std::filesystem::path(folder)/L"Dekoy"/L"subtitles.ini";
    }
    int count(int row) const {
        return row==LanguageRow?int(std::size(languages)):int(settings[row].options.size());
    }
    void load(const std::filesystem::path& file) {
        ini=file;
        if (ini.empty()) return;
        for (int i=0;i<Reset;++i) {
            if (i==Delay) continue;
            auto n=GetPrivateProfileIntW(L"Subtitles",settings[i].label,0,ini.c_str());
            value[i]=n<UINT(count(i))?int(n):0;
        }
    }
    bool save(int row) const {
        if (ini.empty()) return true;
        std::error_code ec;
        std::filesystem::create_directories(ini.parent_path(),ec);
        return !ec && WritePrivateProfileStringW(L"Subtitles",settings[row].label,
            std::to_wstring(value[row]).c_str(),ini.c_str());
    }
    std::wstring label(int row) const {
        if (row==LanguageRow) return languages[value[row]].name;
        if (row==Delay) {
            int ticks=value[row];
            wchar_t buf[24];
            swprintf(buf,24,L"%+.1f s",ticks/10.);
            return buf;
        }
        return settings[row].options[value[row]].first;
    }
    const char* option(int row,bool raised=false) const {
        if (row==Position && raised && value[row]<2) return "70";
        return settings[row].options[value[row]].second;
    }
    template<class Set> void configure(Set set) const {
        set("sub-ass","yes");
        set("embeddedfonts","yes");
        set("sub-back-color","#B8000000");
        for (int row=Size;row<Reset;++row) set(settings[row].property,option(row));
        if (value[LanguageRow]) set("slang",languages[value[LanguageRow]].codes);
    }
};

inline std::filesystem::path pickSubtitle(HWND hwnd) {
    wchar_t path[32768]{};
    OPENFILENAMEW picker{};
    picker.lStructSize=sizeof(picker);
    picker.hwndOwner=hwnd;
    picker.lpstrTitle=L"Dekoy · Add subtitles";
    picker.lpstrFilter=L"Subtitles (*.srt, *.ass, *.ssa, *.vtt)\0*.srt;*.ass;*.ssa;*.vtt\0";
    picker.lpstrFile=path;
    picker.nMaxFile=std::size(path);
    picker.Flags=OFN_FILEMUSTEXIST|OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR|OFN_DONTADDTORECENT|OFN_EXPLORER;
    return GetOpenFileNameW(&picker)?std::filesystem::path(path):std::filesystem::path{};
}

inline bool subtitleFile(const std::filesystem::path& path) {
    if (!path.is_absolute() || path.native().starts_with(L"\\\\")) return false;
    auto ext=path.extension().wstring();
    for (auto suffix:{L".srt",L".ass",L".ssa",L".vtt"}) {
        if (_wcsicmp(ext.c_str(),suffix)) continue;
        std::error_code ec;
        return std::filesystem::is_regular_file(path,ec) && std::filesystem::file_size(path,ec)>0 && !ec;
    }
    return false;
}
} // namespace ui
