#include "adaptive.h"
#include <cassert>
#include <cstdio>

int main() {
    using namespace anime4k;
    Adaptive a;
    Video small{640,360,1920,1080,24};
    Video native{1920,1080,1920,1080,24};
    Video wide{1920,1080,3840,1080,24};
    Video hd{1920,1080,3840,2160,24};
    Video fast{1280,720,3840,2160,60};
    Video down{3840,2160,1920,1080,24};
    assert(native.ceiling()==Balanced && wide.ceiling()==Balanced && down.ceiling()==Off);
    assert(small.ceiling()==Ultra && hd.ceiling()==Quality && fast.ceiling()==Quality);
    double time=0;
    int drops=0;
    auto advance=[&](int n,double ms,bool hold=false,int lost=0) {
        for (int i=0;i<n;++i) a.observe(time+=0.1,drops+=lost,ms,hold);
    };
    a.reset(small);
    advance(50,0);
    assert(a.target==Balanced); // Missing timing cannot promote.
    advance(120,2);
    assert(a.target==Ultra);
    advance(1,100);
    advance(10,5);
    assert(a.target==Ultra);
    advance(3,35);
    assert(a.target==Quality);
    advance(100,2);
    assert(a.target==Quality);
    advance(20,40,true,1);
    assert(a.target==Quality);
    advance(20,40);
    assert(a.target==Performance);
    advance(12,2,false,1);
    assert(a.target==Off);
    advance(350,2);
    assert(a.target>=Performance);
    a.reset(native);
    advance(100,1);
    assert(a.target==Balanced);
    a.reset(down);
    advance(100,1);
    assert(a.target==Off);
    a.reset(fast);
    advance(100,1);
    assert(a.target==Quality);
    advance(5,15);
    assert(a.target==Balanced);
    std::puts("Adaptive policy tests passed");
}
