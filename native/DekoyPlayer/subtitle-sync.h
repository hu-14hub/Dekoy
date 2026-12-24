#pragma once
#include <algorithm>
#include <cmath>
#include <vector>
#include <set>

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
    void advance(double time) {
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
        changed=append(speech,interval) || changed;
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
    }
    void sample(double time,Cue a,Cue b) {
        advance(time);
        if (time<last-.3 || time>last+1) { arabic.clear(); reference.clear(); history.clear(); }
        last=time;
        bool changed=append(arabic,a);
        changed=append(reference,b) || changed;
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
    }
};
}
