export const weights=Object.freeze({
 throughput:25,connectivity:30,availability:12,quality:15,language:10,codec:3,size:2,tracker:3
})
const clamp=n=>Math.max(0,Math.min(1,n))
const aliases={jpn:'ja',eng:'en',japanese:'ja',english:'en',spa:'es',fra:'fr',deu:'de',ger:'de',ara:'ar',chi:'zh',zho:'zh',kor:'ko',por:'pt'}
function lang(s){
 const key=s.toLowerCase().split(/[-_]/)[0]
 return aliases[key]||key
}
function language(list,wanted){
 if(!wanted)return 1
 return !list?.length?0.5:Number(list.some(v=>lang(v)===lang(wanted)))
}

export function describe(release,file){
 const name=[file?.name,release.name].filter(Boolean).join(' ').replaceAll('_',' ')
 const height=name.match(/(?:^|[^\d])(?:(?:\d{3,4}x)(\d{3,4})|(\d{3,4})[pi]\b|(?:4k|uhd)\b)/i)
 const codec=name.match(/\b(?:[xh][ .-]?26[45]|hevc|avc|av1|vp9|vvc|h[ .-]?266|mpeg2)\b/i)?.[0].toLowerCase().replace(/[ .-]/g,'')
 return {resolution:height?Number(height[1]||height[2]||2160):null,
  codec:({x264:'h264',avc:'h264',x265:'hevc',h265:'hevc',h266:'vvc'})[codec]||codec||null,
  bytes:file?.length??release.bytes,audio:release.audio,subtitles:release.subtitles}
}

// Do not sum observations of the same swarm. A normal announce supersedes
// cached provider data, including when it reports zero seeds.
export function trackerEvidence(announce,provider,now=Date.now()){
 for(const [source,stats] of [['announce',announce],['provider',provider]]){
  if(!stats||!Number.isSafeInteger(stats.at)||stats.at<=0||
     ![stats.seeders,stats.leechers].every(n=>Number.isSafeInteger(n)&&n>=0))continue
  const age=now-stats.at
  if(age<0||age>=300000)continue
  const {seeders,leechers,at}=stats
  return {source,seeders,leechers,at,confidence:(1-age/300000)*(source==='announce'?1:0.75)}
 }
 return null
}

export function scoreRelease(media,live={},preferences={}){
 const {resolution=1080,audio='ja',subtitles='en',durationSeconds,
  codecs=['h264','hevc','av1','vp9','mpeg2'],maxBytes=Infinity}=preferences
 if(media.codec&&!codecs.includes(media.codec)||media.bytes>maxBytes)return null
 const target=durationSeconds>0&&media.bytes>0?media.bytes/durationSeconds:1024*1024
 // Limit the influence of a fast first piece when delivery falls off.
 const average=live.verifiedBps||0
 const speed=0.25*average+0.75*Math.min(average,live.postHeaderBps??average)
 const stats=trackerEvidence(live.tracker,live.providerTracker)
 const complete=live.state==='complete'
 const peers=live.peers||0
 const contributors=Math.min(peers,live.contributors||0)
 const responsive=contributors?1/(1+(live.startupMs??0)/4000):0
 const connectivity=0.05*clamp(Math.log2(1+peers)/3)+
  0.50*clamp(Math.log2(1+contributors)/2)+0.30*responsive+
  0.15*clamp(live.connectedFraction||0)
 const factors={
  throughput:complete?1:clamp(Math.log2(1+speed/target)/2),
  connectivity:complete?1:connectivity,
  // Verified startup data carries more confidence than advertised pieces alone.
  availability:complete?1:0.75*clamp(live.coverage||0)+0.25*clamp((live.buffered||0)/Math.min(media.bytes||Infinity,2*target)),
  quality:media.resolution?Math.min(media.resolution/resolution,resolution/media.resolution):0.45,
  language:0.3*language(media.audio,audio)+0.7*language(media.subtitles,subtitles),
  codec:media.codec?(media.codec==='h264'?1:0.9):0.5,
  size:media.bytes?1/(1+media.bytes/1073741824):0.5,
  tracker:stats?stats.confidence*stats.seeders/(stats.seeders+stats.leechers+1):0
 }
 const points=Object.fromEntries(Object.entries(weights).map(([k,w])=>[k,w*factors[k]]))
 return {score:Object.values(points).reduce((a,b)=>a+b,0),points,trackerSource:stats?.source??null}
}
