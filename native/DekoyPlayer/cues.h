#pragma once
#include <atomic>
#include <cctype>

// Only the mpv event thread reads or updates timings. The window can veto autoplay.
struct EpisodeCues {
    struct Range {
        double start=0, end=0;
        bool valid(double duration) const {
            return start>=0 && end>start && end-start<=300 && end<=duration+.25;
        }
    };
    struct Prompt {
        const char* kind="";
        double target=0;
        int countdown=0;
    };
    Range intro, outro, onlineIntro, onlineOutro;
    std::vector<double> chapters;
    int countdownSeconds=5, openingMode=0, endingMode=0;
    bool countdownEnabled=false;
    std::atomic<bool> canceled{false};

    static int classify(std::string name) {
        for (auto& ch:name) ch=char(std::tolower(static_cast<unsigned char>(ch)));
        auto first=name.find_first_not_of(" \t0123456789.-:[]");
        if (first==name.npos) return 0;
        name.erase(0,first);
        auto word=name.substr(0,name.find_first_of(" \t0123456789.-:[]("));
        if (word=="op" || word=="opening" || word=="intro" ||
            name.starts_with("オープニング")) return 1;
        if (word=="ed" || word=="ending" || word=="outro" ||
            name.starts_with("エンディング")) return 2;
        return 0;
    }
    void readChapters(mpv_handle* mpv) {
        chapters.clear();
        intro=outro={};
        int64_t count{};
        double duration{};
        if (mpv_get_property(mpv,"chapter-list/count",MPV_FORMAT_INT64,&count)<0 ||
            count<1 || count>512 ||
            mpv_get_property(mpv,"duration",MPV_FORMAT_DOUBLE,&duration)<0) return;
        double end=duration;
        for (auto n=count;n-->0;) {
            auto prefix="chapter-list/"+std::to_string(n)+"/";
            double start{};
            if (mpv_get_property(mpv,(prefix+"time").c_str(),MPV_FORMAT_DOUBLE,&start)<0 ||
                !std::isfinite(start) || start<0 || start>=end) {
                chapters.clear();
                intro=outro={};
                return;
            }
            int type=classify(property(mpv,(prefix+"title").c_str()));
            Range chapter{start,end};
            if (chapter.valid(duration)) {
                if (type==1 && n+1<count) intro=chapter;
                if (type==2 && !outro.end) outro=chapter;
            }
            if (start>0) chapters.push_back(start);
            end=start;
        }
        std::reverse(chapters.begin(),chapters.end());
    }
    Prompt at(double time,double duration,double speed,bool next) const {
        Prompt result;
        if (!(duration>0 && time>=0 && time<duration)) return result;
        auto op=intro.valid(duration)?intro:onlineIntro;
        auto ed=outro.valid(duration)?outro:onlineOutro;
        if (op.valid(duration) && ed.valid(duration) && op.end>ed.start) {
            op=intro;
            ed=outro;
        }
        auto active=[&](Range r){return r.valid(duration) && time>=r.start && time<r.end;};
        if (openingMode!=2 && active(op)) result={"intro",op.end,0};
        else if (endingMode!=2 && active(ed)) result={"outro",std::min(ed.end,duration),0};
        double remaining=(duration-time)/std::max(.01,speed);
        if (next && countdownEnabled && !canceled && remaining<=countdownSeconds)
            result.countdown=int(std::ceil(remaining));
        return result;
    }
};
