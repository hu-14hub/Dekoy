#pragma once
#include <algorithm>
#include <cmath>
#include <vector>
#include <set>
#include <filesystem>
#include <fstream>
#include <sstream>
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
    // Score the improvement over zero and agreement across both halves.
    // Never use a handful of nearly periodic lines for a fast lock.
    bool calibrate(std::vector<double> offsets,int ends,size_t available,double span,
                   bool audio,const std::vector<Cue>& target) {
        const int n=int(offsets.size());
        auto median=[](std::vector<double> v){
            std::sort(v.begin(),v.end());
            return (v[(v.size()-1)/2]+v[v.size()/2])*.5;
        };
        double shift=median(offsets);
        std::vector<double> residual;
        int improved=0;
        for(double d:offsets){
            residual.push_back(std::abs(d-shift));
            improved+=std::abs(d)>residual.back()+.06;
        }
        double mad=median(residual);
        auto mid=offsets.begin()+n/2;
        double spread=std::abs(median({offsets.begin(),mid})-median({mid,offsets.end()}));
        bool tight=mad<=(audio?.085:.04) && spread<=(audio?.16:.08);
        int score=int(35*n/available)+25*ends/n+(tight?25:0)+std::min(n*2,15);
        bool strong=tight && score>=82 && ends*4>=3*n;
        if(n<7){
            double low=100,high=0;
            for(size_t i=1;i<target.size();++i){
                double gap=target[i].start-target[i-1].start;
                low=std::min(low,gap);
                high=std::max(high,gap);
            }
            if(!strong || n<(audio?6:5) || span<(audio?10:8) || high-low<.55 ||
               size_t(n)!=available || ends!=n || std::abs(shift)<.5) return false;
        } else if(span<(audio?15:10) || score<50) return false;
        double threshold=strong && n>=7 ? (audio?.23:.14) : (audio?.50:.35);
        if(std::abs(shift)>=threshold){
            if(improved*4<3*n || spread>(audio?.35:.23)) return false;
            correction=std::round(shift*100)/100;
        }
        evidence(n,available,strong);
        done=true;
        audioMatched=audio;
        saveBaseline();
        return true;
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
        std::string bytes(size_t(in.tellg()),0);
        in.seekg(0);
        if(!in.read(bytes.data(),bytes.size())) return;
        // Timing syntax is ASCII even for UTF-16 sidecars. Never transcode the rendered file.
        if(bytes.starts_with("\xff\xfe") || bytes.starts_with("\xfe\xff")){
            bool little=bytes[0]=='\xff';
            size_t used=0;
            for(size_t i=2;i+1<bytes.size();i+=2)
                bytes[used++]=bytes[i+little]?'?':bytes[i+!little];
            bytes.resize(used);
        } else if(bytes.starts_with("\xef\xbb\xbf")) bytes.erase(0,3);
        std::istringstream lines(std::move(bytes));
        auto stamp=[](const char* s) {
            int h=0,m=0,sec=0,ms=0;
            char sep=0;
            if (std::sscanf(s,"%3d:%2d:%2d%c%3d",&h,&m,&sec,&sep,&ms)!=5) {
                h=0;
                if(std::sscanf(s,"%2d:%2d%c%3d",&m,&sec,&sep,&ms)!=4) return -1.;
            }
            if ((sep!='.' && sep!=',') || m>=60 || sec>=60) return -1.;
            return h*3600.+m*60+sec+ms*.001;
        };
        std::string line;
        while (index.size()<20000 && std::getline(lines,line)) {
            auto pos=line.find("-->");
            double a,b;
            if (pos!=std::string::npos) {
                a=stamp(line.c_str());
                b=stamp(line.c_str()+pos+3);
            } else if (line.starts_with("Dialogue:")) {
                if(line.find("{\\k")!=line.npos || line.find("\\p1")!=line.npos) continue;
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
    struct Segment {
        double start,offset;
        int pairs;
        double slope=0,mid=0,first=0,last=0;
        bool audio=false;
    };
    std::vector<Segment> segments;
    double activeStart=-1;
    void remember(double start,double offset,int pairs) {
        if (segments.size()>=128) return;
        auto at=std::lower_bound(segments.begin(),segments.end(),start,
            [](Segment s,double t){return s.start<t;});
        if (at!=segments.end() && std::abs(at->start-start)<.5) *at={start,offset,pairs};
        else segments.insert(at,{start,offset,pairs});
    }
    void saveClock() {
        for(auto& s:segments) if(s.start==activeStart){
            s.offset=rate?delay:correction;
            s.slope=rate;
            s.mid=anchor;
            s.first=from;
            s.last=to;
            s.audio=audioMatched;
            s.pairs=matched;
        }
    }
    void accept(double start,double offset,int pairs,bool audio) {
        if (segments.empty()){
            remember(0,correction,matched);
            activeStart=0;
        }
        saveClock();
        correction=std::round(offset*100)/100;
        remember(start,correction,pairs);
        activeStart=start;
        evidence(pairs,pairs,true);
        audioMatched=audio;
        done=true;
        rate=0;
        saveClock();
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
    bool jump(const std::vector<Cue>& target,bool audio,bool recent=false) {
        if (!allowDrift || target.empty()) return false;
        const auto& source=index.empty()?arabic:index;
        const size_t minimum=audio?7:5;
        if (source.size()<minimum || target.size()<minimum) return false;
        // A new cut can be outvoted by the preceding scene. Check a full,
        // distinctive suffix separately, but only after losing the current clock.
        if(!recent && done && !index.empty() && target.size()>minimum){
            auto b=target.back();
            auto a=std::lower_bound(index.begin(),index.end(),b.start-correction-.4,
                [](Cue x,double t){return x.start<t;});
            if(a!=index.end() && a->start<=b.start-correction+.4 &&
               std::abs(a->end+correction-b.end)<(audio?.8:.46))return false;
            if(jump(target,audio,true))return true;
        }
        const auto begin=target.end()-std::min<size_t>(target.size(),recent?minimum:(audio?12:10));
        const double tolerance=recent?(audio?.18:.09):(audio?.32:.23);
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
        if(recent && best.count!=int(minimum)) return false;
        if (best.count==int(minimum) && (best.score!=3*best.count ||
            std::abs(best.shift-correction)<1.5 || !done)) return false;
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
                    rate=s.slope;
                    anchor=s.mid;
                    from=s.first;
                    to=s.last;
                    audioMatched=s.audio;
                    delay=correction=s.offset;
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
            if (history.empty() || mid>=history.back().t+20) {
                if (history.size()==32) history.erase(history.begin());
                history.push_back({mid,offset});
            }
            if (history.size()<5) return;
            width=history.back().t-history.front().t;
            slopes.clear();
            offsets.clear();
            for (auto x:history) for (auto y:history)
                if (y.t-x.t>=width*.4) slopes.push_back((y.d-x.d)/(y.t-x.t));
            slope=median(slopes);
            // Require a sustained change well above the jitter of the window centers.
            const double change=std::abs(slope)*width;
            const bool cleanClock=error/best.size()<.012 && std::abs(std::abs(slope)-.001)<.00005;
            if (std::abs(slope)>.05 || change<(cleanClock?.08:(audio?.205:.115))) return;
            for (auto p:history) offsets.push_back(p.d-slope*(p.t-mid));
            offset=median(offsets);
            for (double value:offsets)
                if (std::abs(value-offset)>std::min(change*.32,cleanClock?.012:(audio ? .18:.09))) return;
            // Snap only within measured noise of a common 24/23.976 clock.
            if(std::abs(std::abs(slope)-.001)<.000035) slope=std::copysign(.001,slope);
        } else history.clear();
        evidence(int(best.size()),std::min(arabic.size(),target.size()),error/best.size()<(audio ? .08 : .045));
        rate=slope;
        anchor=mid;
        delay=offset;
        from=best.front().t;
        to=best.back().t;
        done=true;
        audioMatched=audio;
        saveClock();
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
        if (!changed || arabic.size()<6 || speech.size()<6) return;

        if (allowDrift && fresh) drift(time,speech,true);
        if (done) return;
        // Search wider than the accepted range to reject periodic dialogue
        // and out-of-range shifts. Limit the work to the last 40 cues.
        double scores[601]{},best=0,shift=0;
        int matches=0,ends=0;
        std::vector<double> chosen;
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
                chosen.assign(offsets,offsets+n);
                std::sort(offsets,offsets+n);
                shift=offsets[n/2];
            }
        }
        if (matches<6 || span<10 || ends*2<matches || std::abs(shift)>10 ||
            matches*2<int(std::min(arabic.size(),speech.size()))) return;
        for (int i=0;i<=600;++i)
            if (std::abs((i-300)*.05-shift)>.65 && scores[i]>=best*.75) return;
        calibrate(chosen,ends,std::min(arabic.size(),speech.size()),span,true,speech);
    }
    void saveBaseline() {
        if (!allowDrift || segments.empty() || activeStart!=0) return;
        saveClock();
    }
    void sample(double time,Cue a,Cue b) {
        advance(time);
        if (time<last-.3 || time>last+1) { arabic.clear(); reference.clear(); history.clear(); }
        last=time;
        bool changed=append(arabic,a);
        bool fresh=append(reference,b);
        if (fresh && (closingPair() || jump(reference,false))) return;
        changed=fresh || changed;
        if (!changed || arabic.size()<5 || reference.size()<5) return;
        if (allowDrift && fresh) drift(time,reference,false);
        if (done) return;
        // A candidate shift needs distinct, ordered pairs with matching durations.
        // Reject periodic dialogue where another shift explains almost as many cues.
        std::vector<std::pair<double,int>> scores;
        int best=0,ends=0;
        double width=0;
        std::vector<double> chosen;
        double shift=0;
        for (auto x:arabic) for (auto y:reference) {
            double d=y.start-x.start;
            if (std::abs(d)>30 || std::abs(y.end-x.end-d)>.35) continue;
            if (std::any_of(scores.begin(),scores.end(),[&](auto p){return std::abs(p.first-d)<.025;})) continue;
            std::vector<double> offsets;
            size_t j=0;
            double first=-1,span=0;
            int aligned=0;
            for (auto cue:arabic) {
                while (j<reference.size() && reference[j].start<cue.start+d-.18) ++j;
                if (j==reference.size()) break;
                auto ref=reference[j];
                if (std::abs(ref.start-cue.start-d)>.18 || std::abs(ref.end-cue.end-d)>.3) continue;
                ++j;
                if (first<0) first=cue.start;
                span=cue.start-first;
                offsets.push_back(ref.start-cue.start);
                aligned+=std::abs((ref.end-ref.start)-(cue.end-cue.start))<.2;
            }
            int n=int(offsets.size());
            scores.emplace_back(d,n);
            if (n>best && span>=8) {
                chosen=offsets;
                ends=aligned;
                width=span;
                std::sort(offsets.begin(),offsets.end());
                best=n;
                shift=offsets[n/2];
            }
        }
        if (std::abs(shift)>10 || best<5 || best*2<int(std::min(arabic.size(),reference.size()))) return;
        for (auto [d,n]:scores) if (std::abs(d-shift)>.38 && n>=best-1) return;
        calibrate(chosen,ends,std::min(arabic.size(),reference.size()),width,false,reference);
    }
};
}
