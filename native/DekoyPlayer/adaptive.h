#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace anime4k {
enum Preset { Off, Performance, Balanced, Quality, Ultra, Automatic, Count };

struct Video {
    int width, height, outputWidth, outputHeight;
    double fps;
    bool operator==(const Video&) const = default;

    Preset ceiling() const {
        if (width<=0 || height<=0 || outputWidth<=0 || outputHeight<=0) return Off;
        // Preserve aspect ratio. Bars outside the fitted picture don't need upscaling.
        double scale=std::min(double(outputWidth)/width,double(outputHeight)/height);
        if (scale<.99) return Off; // Allow small viewport rounding at native size.
        if (scale<=1.2 || double(width)*height>1920*1080) return Balanced;
        if (scale<1.5 || fps>50 || double(width)*height>1280*720) return Quality;
        return Ultra;
    }
};

// One observation per client poll (~100 ms). Isolated compile spikes and seeks
// must not force a change. Back off longer after a tier exceeds the budget.
struct Adaptive {
    Video video{};
    Preset target=Off;
    unsigned settle=0, slow=0, fast=0, cooldown=0;
    int64_t lastDrops=-1;
    double lastTime=-1;
    void reset(Video input) {
        *this={};
        video=input;
        target=std::min(Balanced,input.ceiling());
        settle=6;
    }
    void observe(double time,int64_t drops,double gpuMs,bool hold) {
        bool gap=lastTime<0 || time<lastTime || time-lastTime>0.8;
        bool dropped=lastDrops>=0 && drops>lastDrops;
        lastDrops=drops;
        lastTime=time;
        if (hold || gap) {
            slow=fast=0;
            settle=6;
            return;
        }
        if (settle) { --settle; return; }
        if (cooldown) --cooldown;
        double budget=1000.0/video.fps;
        bool measured=gpuMs>0 && std::isfinite(gpuMs);
        if (dropped || (measured && gpuMs>budget*.78)) {
            ++slow;
            fast=0;
        } else if (measured) {
            if (slow) --slow;
            if (!cooldown && gpuMs<budget*.32) ++fast;
            else fast=0;
        }
        if (slow>=3 && target>Off) {
            target=static_cast<Preset>(target-1);
            cooldown=120;
        } else if (fast>=12 && target<video.ceiling()) {
            target=static_cast<Preset>(target+1);
        } else return;
        slow=fast=0;
        settle=8;
    }
};
}
