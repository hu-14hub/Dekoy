#pragma once
#include <algorithm>
#include <cmath>
#include <vector>

namespace ui {
// Compare cue boundaries, never dialogue text. One decision per playback track.
struct SubtitleSync {
    struct Cue { double start,end; };
    std::vector<Cue> arabic,reference;
    double last=-1, correction=0;
    bool done=false;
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

    // Silero splits and joins lines differently from subtitles. Match ordered
    // onsets one-to-one and use ends as additional evidence, not exact limits.
    void sampleSpeech(double time,Cue cue,Cue interval,unsigned generation,unsigned count) {
        if (done) return;
        if (generation!=epoch || count<windows || time<last-.3 || time>last+1) {
            arabic.clear();
            speech.clear();
        }
        epoch=generation;
        windows=count;
        last=time;
        if (!count) return;
        bool changed=append(arabic,cue);
        changed=append(speech,interval) || changed;
        if (!changed || arabic.size()<7 || speech.size()<7) return;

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
        done=audioMatched=true;
        if (std::abs(shift)>=.5) correction=std::round(shift*100)/100;
    }
    void sample(double time,Cue a,Cue b) {
        if (done) return;
        if (time<last-.3 || time>last+1) { arabic.clear(); reference.clear(); }
        last=time;
        bool changed=append(arabic,a);
        changed=append(reference,b) || changed;
        if (!changed || arabic.size()<7 || reference.size()<7) return;
        // A candidate shift needs distinct, ordered pairs with matching durations.
        // Reject periodic dialogue where another shift explains almost as many cues.
        std::vector<std::pair<double,int>> scores;
        int best=0;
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
            }
        }
        if (std::abs(shift)>10 || best<7 || best*2<int(std::min(arabic.size(),reference.size()))) return;
        for (auto [d,n]:scores) if (std::abs(d-shift)>.38 && n>=best-1) return;
        done=true;
        if (std::abs(shift)>=.35) correction=std::round(shift*100)/100;
    }
};
}
