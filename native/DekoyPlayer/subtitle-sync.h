#pragma once
#include <algorithm>
#include <cmath>
#include <vector>
#include <set>
#include <filesystem>
#include <fstream>
#include <cstdio>

namespace ui {
// Compare cue boundaries, never dialogue text.
struct SyncStatus {
    const char* state="Waiting for subtitles";
    const char* source="None";
    const char* confidence="Pending";
    int mode=0;
};
struct SubtitleSync {
    struct Cue { double start,end; };
    std::vector<Cue> arabic,reference;
    double last=-1, correction=0;
    bool done=false,allowDrift=true;
    int matched=0;
    const char* confidence="Pending";
    // Qualitative support for the accepted estimate, not a probability.
    void evidence(int pairs,size_t available,bool consistent) {
        matched=pairs;
        if (pairs<3) { confidence="Low"; return; }
        confidence=consistent && pairs>=9 && size_t(pairs)*4>=available*3 ? "High" : "Moderate";
    }
    static bool append(std::vector<Cue>& cues,Cue c) {
        if (!std::isfinite(c.start)||!std::isfinite(c.end)||c.start<0||
            c.end-c.start<.3||c.end-c.start>12) return false;
        if (!cues.empty() && c.start<=cues.back().start+.1) return false;
        if (cues.size()==40) cues.erase(cues.begin());
        cues.push_back(c);
        return true;
    }
    std::vector<Cue> speech;
    unsigned epoch=0,windows=0;
    bool audioMatched=false;

    // MPV reports source cue timestamps even after sub-delay is applied.
    // Fit delay against media time, so a seek can evaluate the same clock.
    double rate=0,anchor=0,delay=0,from=0,to=0;
    struct Pair { double t,d; };
    std::vector<Pair> history;
    double projected(double time) const { return delay+rate*(time-anchor); }
    double predicted(double time) const {
        // Limit extrapolation through silent stretches and distant seeks.
        double margin=std::max(180.,4*(to-from));
        return projected(std::clamp(time,from-margin,to+margin));
    }
    // Timings only. Index local sidecars so a seek or a late subtitle
    // can be matched without waiting for both clocks to overlap.
    std::vector<Cue> index;
    void loadTimings(const std::filesystem::path& path) {
        std::ifstream in(path,std::ios::binary|std::ios::ate);
        if (!in || in.tellg()>4*1024*1024) return;
        in.seekg(0);
        auto stamp=[](const char* s) {
            int h=0,m=0,sec=0,ms=0;
            char sep=0;
            if (std::sscanf(s,"%3d:%2d:%2d%c%3d",&h,&m,&sec,&sep,&ms)!=5 ||
                (sep!='.' && sep!=',') || m>=60 || sec>=60) return -1.;
            return h*3600.+m*60+sec+ms*.001;
        };
        std::string line;
        while (index.size()<20000 && std::getline(in,line)) {
            auto pos=line.find("-->");
            double a,b;
            if (pos!=std::string::npos) {
                a=stamp(line.c_str());
                b=stamp(line.c_str()+pos+3);
            } else if (line.starts_with("Dialogue:")) {
                auto comma=line.find(',');
                if (comma==line.npos) continue;
                auto next=line.find(',',comma+1);
                if (next==line.npos) continue;
                auto ass=[](const char* s) {
                    int h,m,sec,cs;
                    if (std::sscanf(s,"%3d:%2d:%2d.%2d",&h,&m,&sec,&cs)!=4) return -1.;
                    return h*3600.+m*60+sec+cs*.01;
                };
                a=ass(line.c_str()+comma+1);
                b=ass(line.c_str()+next+1);
            } else continue;
            if (a>=0 && b-a>=.3 && b-a<=12) index.push_back({a,b});
        }
        // Overlapping ASS layers can produce identical timings after conversion.
        std::sort(index.begin(),index.end(),[](Cue a,Cue b){
            return a.start==b.start?a.end<b.end:a.start<b.start;
        });
        index.erase(std::unique(index.begin(),index.end(),[](Cue a,Cue b){
            return a.start==b.start && a.end==b.end;
        }),index.end());
    }

    // Boundaries are in media time, never subtitle time. A new manual
    // selection, reanalysis or timing override discards the whole map.
    struct Segment { double start,offset; int pairs; };
    std::vector<Segment> segments;
    double activeStart=-1;
    void remember(double start,double offset,int pairs) {
        if (segments.size()>=128) return;
        auto at=std::lower_bound(segments.begin(),segments.end(),start,
            [](Segment s,double t){return s.start<t;});
        if (at!=segments.end() && std::abs(at->start-start)<.5) *at={start,offset,pairs};
        else segments.insert(at,{start,offset,pairs});
    }
    void accept(double start,double offset,int pairs,bool audio) {
        if (segments.empty()) remember(0,correction,matched);
        correction=std::round(offset*100)/100;
        remember(start,correction,pairs);
        activeStart=start;
        evidence(pairs,pairs,true);
        audioMatched=audio;
        done=true;
        rate=0;
        history.clear();
        arabic.clear();
        reference.clear();
        speech.clear();
    }

    // Short post-credit dialogue rarely supplies a full window. Only
    // reconsider a learned clock for an isolated final pair with matching
    // spacing, a matching final end, and a bounded change near media end.
    double duration=0;
    bool closingPair() {
        if (!allowDrift || !done || rate || segments.empty() || duration<=0 ||
            index.size()<4 || reference.size()<2) return false;
        const auto a=index.end()-2,b=reference.end()-2;
        if (duration-b[1].end>45 || duration<b[1].end ||
            (a->start-a[-1].end<55 && a[-1].start-a[-2].end<55) ||
            (reference.size()>2 && b->start-b[-1].end<45)) return false;
        double d=b->start-a->start,second=b[1].start-a[1].start;
        if (a[1].start-a->start<2.5 || a[1].start-a->start>8 ||
            std::abs(d-second)>.12 || std::abs(b[1].end-a[1].end-second)>.55 ||
            std::abs(d-correction)<1 || std::abs(d-correction)>8 || std::abs(d)>60) return false;
        accept(b->start-.35,(d+second)/2,2,false);
        return true;
    }

    // Score the newest dialogue independently of old scenes. Require a
    // unique ordered alignment and agreement on durations as well as starts.
    bool jump(const std::vector<Cue>& target,bool audio) {
        if (!allowDrift || target.empty()) return false;
        const auto& source=index.empty()?arabic:index;
        const size_t minimum=audio?8:6;
        if (source.size()<minimum || target.size()<minimum) return false;
        const auto begin=target.end()-std::min<size_t>(target.size(),audio?12:10);
        const double tolerance=audio?.32:.23;
        auto lower=[&](double t){
            return std::lower_bound(source.begin(),source.end(),t,
                [](Cue a,double v){return a.start<v;});
        };
        auto lo=lower(begin->start-60),hi=lower(target.back().start+60);
        if (hi-lo>256) return false;
        struct Fit { double shift,start; int score,count; };
        std::vector<Fit> fits;
        std::set<int> tested;
        Fit best{};
        for (auto x=begin;x!=target.end();++x) for (auto y=lo;y!=hi;++y) {
            double d=x->start-y->start;
            if (std::abs(d)>60 || !tested.insert(int(std::round(d*25))).second) continue;
            std::vector<double> offsets;
            int ends=0;
            double first=0,lastMatch=0;
            auto a=lo;
            for (auto b=begin;b!=target.end();++b) {
                while (a!=hi && a->start<b->start-d-tolerance) ++a;
                if (a==hi) break;
                if (a->start>b->start-d+tolerance) continue;
                if (offsets.empty()) first=b->start;
                lastMatch=b->start;
                offsets.push_back(b->start-a->start);
                ends+=std::abs(b->end-a->end-d)<(audio?.8:.46);
                ++a;
            }
            int n=int(offsets.size());
            if (n<4 || ends*2<n) continue;
            std::sort(offsets.begin(),offsets.end());
            Fit f{offsets[n/2],first,2*n+ends,n};
            fits.push_back(f);
            if (f.score>best.score && lastMatch==target.back().start &&
                lastMatch-first>=(audio?15:10) && offsets.back()-offsets.front()<=(audio?.47:.36))
                best=f;
        }
        if (best.count<int(minimum) || std::abs(best.shift-correction)<(rate?2.:.85)) return false;
        // Preserve conservative initial calibration for unindexed tracks.
        if (!done && (index.empty() || std::abs(best.shift)<=3)) return false;
        for (auto f:fits)
            if (std::abs(f.shift-best.shift)>.55 && f.score>=best.score*.78) return false;
        // Include a split or merged first line when its onset agrees
        // within half a second. Keep it out of the offset estimator.
        for (auto b=begin;b!=target.end() && b->start<best.start;++b) {
            auto a=lower(b->start-best.shift-.5);
            if (a!=source.end() && std::abs(a->start+best.shift-b->start)<.5 &&
                best.start-b->start<15) best.start=b->start;
        }
        accept(std::max(0.,best.start-.35),best.shift,best.count,audio);
        return true;
    }

    void advance(double time) {
        if (allowDrift && !segments.empty()) {
            auto it=std::upper_bound(segments.begin(),segments.end(),time,
                [](double t,Segment s){return t<s.start;});
            if (it!=segments.begin()) {
                auto s=*--it;
                if (s.start!=activeStart) {
                    activeStart=s.start;
                    rate=0;
                    correction=s.offset;
                    // A late first match leaves the earlier timeline uncalibrated.
                    done=s.pairs>0;
                    if (done) evidence(s.pairs,s.pairs,true);
                    else { matched=0; confidence="Pending"; audioMatched=false; }
                    arabic.clear(); reference.clear(); speech.clear(); history.clear();
                }
            }
        }
        if (!rate) return;
        double value=predicted(time);
        if (std::abs(value-correction)>=.035) correction=std::round(value*100)/100;
    }

    void drift(double time,const std::vector<Cue>& target,bool audio) {
        if (arabic.size()<11 || target.size()<11) return;
        const double span=target.back().start-target.front().start;
        if (span<26) return;
        const double tolerance=audio ? .26:.13;
        struct Fit {
            double offset;
            int score;
        };
        const double mid=target.front().start+span/2;
        // Generate possible clock rates from distant pairs. Only compare
        // plausible local offsets, and retain at most one vote per cue.
        std::vector<Pair> candidates;
        for (auto b:target) for (auto a:arabic) {
            double d=b.start-a.start;
            if (std::abs(d-(rate?projected(b.start):correction))>12 ||
                std::abs(b.end-a.end-d)>(audio?1.2:.45)) continue;
            candidates.push_back({b.start,d});
        }
        if (candidates.size()>600) return; // Too dense to match reliably.
        std::vector<Fit> fits;
        std::vector<Pair> best;
        std::set<std::pair<int,int>> tested;
        int top=0;
        for (auto x:candidates) for (auto y:candidates) {
            if (y.t-x.t<span*.6) continue;
            double slope=(y.d-x.d)/(y.t-x.t);
            if (std::abs(slope)>.055) continue;
            double offset=x.d+slope*(mid-x.t);
            if (!tested.emplace(int(std::round(offset*25)),int(std::round(slope*span*20))).second) continue;
            std::vector<Pair> pairs;
            size_t j=0;
            int score=0;
            for (auto b:target) {
                double d=offset+slope*(b.start-mid);
                while (j<arabic.size() && arabic[j].start<b.start-d-tolerance) ++j;
                if (j==arabic.size()) break;
                auto a=arabic[j];
                if (std::abs(b.start-a.start-d)>tolerance) continue;
                ++j;
                pairs.push_back({b.start,b.start-a.start});
                score+=2+(std::abs(b.end-a.end-d)<(audio ? .8:.3));
            }
            fits.push_back({offset,score});
            if (score>top) { top=score; best=std::move(pairs); }
        }
        if (best.size()<11 || best.size()*2<std::min(arabic.size(),target.size()) ||
            top*2<int(best.size()*5)) return;
        double width=best.back().t-best.front().t;
        if (width<26) return;
        // Median pair slope resists individual mistimed lines. Require a
        // consistent trend in both halves, not just a jump between scenes.
        auto median=[](std::vector<double>& values){
            std::sort(values.begin(),values.end());
            return values[values.size()/2];
        };
        std::vector<double> slopes,offsets;
        for (auto x:best) for (auto y:best)
            if (y.t-x.t>=width*.25) slopes.push_back((y.d-x.d)/(y.t-x.t));
        double slope=median(slopes);
        if (std::abs(slope)>.05) return;
        for (auto p:best) offsets.push_back(p.d-slope*(p.t-mid));
        double offset=median(offsets);
        if (std::abs(offset-(rate?projected(mid):0))>10) return;
        for (auto f:fits)
            if (f.score>=top*.8 && std::abs(f.offset-offset)>.55) return;
        int thirds[3]{};
        double error=0;
        for (auto p:best) {
            ++thirds[std::min(2,int(3*(p.t-best.front().t)/width))];
            error+=std::abs(p.d-offset-slope*(p.t-mid));
        }
        if (*std::min_element(thirds,thirds+3)<2 || error/best.size()>(audio ? .12:.065)) return;
        if (std::abs(slope)*width<(audio ? .60:.32)) {
            // Small clock differences can take minutes to exceed cue jitter.
            // Keep sparse, validated window centers, never the dialogue itself.
            if (history.empty() || mid>=history.back().t+30) {
                if (history.size()==32) history.erase(history.begin());
                history.push_back({mid,offset});
            }
            if (history.size()<6) return;
            width=history.back().t-history.front().t;
            slopes.clear();
            offsets.clear();
            for (auto x:history) for (auto y:history)
                if (y.t-x.t>=width*.4) slopes.push_back((y.d-x.d)/(y.t-x.t));
            slope=median(slopes);
            if (std::abs(slope)>.05 || std::abs(slope)*width<(audio ? .60:.32)) return;
            for (auto p:history) offsets.push_back(p.d-slope*(p.t-mid));
            offset=median(offsets);
            for (double value:offsets)
                if (std::abs(value-offset)>(audio ? .18:.09)) return;
        } else history.clear();
        evidence(int(best.size()),std::min(arabic.size(),target.size()),error/best.size()<(audio ? .08 : .045));
        rate=slope;
        anchor=mid;
        delay=offset;
        from=best.front().t;
        to=best.back().t;
        done=true;
        audioMatched=audio;
        advance(time);
    }

    // Silero splits and joins lines differently from subtitles. Match ordered
    // onsets one-to-one and use ends as additional evidence, not exact limits.
    void sampleSpeech(double time,Cue cue,Cue interval,unsigned generation,unsigned count) {
        advance(time);
        if (generation!=epoch || count<windows || time<last-.3 || time>last+1) {
            arabic.clear();
            speech.clear();
            history.clear();
        }
        epoch=generation;
        windows=count;
        last=time;
        if (!count) return;
        bool changed=append(arabic,cue);
        bool fresh=append(speech,interval);
        if (fresh && jump(speech,true)) return;
        changed=fresh || changed;
        if (!changed || arabic.size()<7 || speech.size()<7) return;

        if (allowDrift) drift(time,speech,true);
        if (done) return;
        // Search wider than the accepted range to reject periodic dialogue
        // and out-of-range shifts. Limit the work to the last 40 cues.
        double scores[601]{},best=0,shift=0;
        int matches=0,ends=0;
        double span=0;
        for (int i=0;i<=600;++i) {
            double d=(i-300)*.05;
            size_t j=0;
            double offsets[40],first=-1,width=0;
            int n=0,aligned=0;
            for (auto a:arabic) {
                double target=a.start+d;
                while (j<speech.size() && speech[j].start<target-.32) ++j;
                if (j==speech.size()) break;
                if (speech[j].start>target+.32) continue;
                auto b=speech[j++];
                if (first<0) first=a.start;
                width=a.start-first;
                offsets[n++]=b.start-a.start;
                scores[i]+=1-std::abs(b.start-target);
                if (std::abs(b.end-a.end-d)<.8) {
                    scores[i]+=.5;
                    ++aligned;
                }
            }
            if (scores[i]>best) {
                best=scores[i];
                matches=n;
                ends=aligned;
                span=width;
                std::sort(offsets,offsets+n);
                shift=offsets[n/2];
            }
        }
        if (matches<7 || span<15 || ends*2<matches || std::abs(shift)>10 ||
            matches*2<int(std::min(arabic.size(),speech.size()))) return;
        for (int i=0;i<=600;++i)
            if (std::abs((i-300)*.05-shift)>.65 && scores[i]>=best*.75) return;
        evidence(matches,std::min(arabic.size(),speech.size()),ends*4>=matches*3);
        done=audioMatched=true;
        if (std::abs(shift)>=.5) correction=std::round(shift*100)/100;
        saveBaseline();
    }
    void saveBaseline() {
        if (!allowDrift || segments.empty() || activeStart!=0) return;
        remember(0,correction,matched);
    }
    void sample(double time,Cue a,Cue b) {
        advance(time);
        if (time<last-.3 || time>last+1) { arabic.clear(); reference.clear(); history.clear(); }
        last=time;
        bool changed=append(arabic,a);
        bool fresh=append(reference,b);
        if (fresh && (closingPair() || jump(reference,false))) return;
        changed=fresh || changed;
        if (!changed || arabic.size()<7 || reference.size()<7) return;
        if (allowDrift) drift(time,reference,false);
        if (done) return;
        // A candidate shift needs distinct, ordered pairs with matching durations.
        // Reject periodic dialogue where another shift explains almost as many cues.
        std::vector<std::pair<double,int>> scores;
        int best=0,nearMedian=0;
        double shift=0;
        for (auto x:arabic) for (auto y:reference) {
            double d=y.start-x.start;
            if (std::abs(d)>30 || std::abs(y.end-x.end-d)>.35) continue;
            if (std::any_of(scores.begin(),scores.end(),[&](auto p){return std::abs(p.first-d)<.025;})) continue;
            std::vector<double> offsets;
            size_t j=0;
            double first=-1,span=0;
            for (auto cue:arabic) {
                while (j<reference.size() && reference[j].start<cue.start+d-.18) ++j;
                if (j==reference.size()) break;
                auto ref=reference[j];
                if (std::abs(ref.start-cue.start-d)>.18 || std::abs(ref.end-cue.end-d)>.3) continue;
                ++j;
                if (first<0) first=cue.start;
                span=cue.start-first;
                offsets.push_back(ref.start-cue.start);
            }
            int n=int(offsets.size());
            scores.emplace_back(d,n);
            if (n>best && span>=10) {
                std::sort(offsets.begin(),offsets.end());
                best=n;
                shift=offsets[n/2];
                nearMedian=int(std::count_if(offsets.begin(),offsets.end(),[&](double d){ return std::abs(d-shift)<.1; }));
            }
        }
        if (std::abs(shift)>10 || best<7 || best*2<int(std::min(arabic.size(),reference.size()))) return;
        for (auto [d,n]:scores) if (std::abs(d-shift)>.38 && n>=best-1) return;
        evidence(best,std::min(arabic.size(),reference.size()),nearMedian*4>=best*3);
        done=true;
        if (std::abs(shift)>=.35) correction=std::round(shift*100)/100;
        saveBaseline();
    }
};
}
