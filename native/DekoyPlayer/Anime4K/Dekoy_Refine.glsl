//!HOOK MAIN
//!BIND HOOKED
//!DESC DEKOY - suppress compression noise before CNN restoration

vec4 hook() {
    vec4 a = HOOKED_tex(HOOKED_pos);
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int i=-1; i<=1; i++) for (int j=-1; j<=1; j++) {
        vec3 p = HOOKED_texOff(vec2(i,j)).rgb;
        float weight = 1.0-smoothstep(.016,.092,length(p-a.rgb));
        sum += weight*p;
        total += weight;
    }
    // Warm colors are a proxy for skin. Retain fine features in this range.
    float skin = smoothstep(0.0,.09,a.r-a.b)*(1.0-smoothstep(.04,.13,abs(a.g-mix(a.b,a.r,.48))));
    return vec4(mix(a.rgb,sum/total,.52-.28*skin),a.a);
}

//!HOOK OUTPUT
//!BIND HOOKED
//!DESC DEKOY - bounded detail and gradient smoothing after scaling

vec4 hook() {
    vec4 a = HOOKED_tex(HOOKED_pos);
    vec3 lo = vec3(1.0), hi = vec3(0.0), sum = vec3(0.0);
    const vec3 luma = vec3(.2126,.7152,.0722);
    for (int i=-1; i<=1; i++) for (int j=-1; j<=1; j++) {
        if (i==0 && j==0) continue;
        vec3 p = HOOKED_texOff(vec2(i,j)).rgb;
        lo = min(lo,p);
        hi = max(hi,p);
        if (i==0 || j==0) sum += p;
    }
    vec3 avg = sum*.25;
    float skin = smoothstep(.01,.09,a.r-a.b)*(1.0-smoothstep(.04,.13,abs(a.g-mix(a.b,a.r,.48))));
    float delta = dot(a.rgb-avg,luma);
    float span = dot(hi-lo,luma);
    float strength = smoothstep(.015,.12,span)*(1.0-smoothstep(.22,.62,span));
    float sharp = clamp(delta*.65*strength*(1.0-.55*skin),-.032,.032);
    // Suppress overshoots without clipping high-contrast ink or single-pixel lines.
    vec3 v = a.rgb+sharp;
    float margin = .007+.045*smoothstep(.06,.32,span);
    float ringing = .82*(1.0-smoothstep(.045,.15,abs(delta)))*(1.0-.55*skin);
    v = mix(v,clamp(v,lo-margin,hi+margin),ringing);
    float gradient = (1.0-smoothstep(.004,.022,span))*(1.0-smoothstep(.002,.012,abs(delta)));
    return vec4(mix(v,avg,.35*gradient*(1.0-.6*skin)),a.a);
}
