import {embeddedSubtitles} from './subtitle-tracks.mjs'
export const weights=Object.freeze({
 throughput:25,connectivity:20,availability:15,quality:15,language:15,history:5,codec:2,size:1,tracker:2
})
const clamp=n=>Math.max(0,Math.min(1,n))
const aliases={jpn:'ja',eng:'en',japanese:'ja',english:'en',spa:'es',fra:'fr',deu:'de',ger:'de',ara:'ar',arabic:'ar','العربية':'ar','عربي':'ar','عربية':'ar',chi:'zh',zho:'zh',kor:'ko',por:'pt',fre:'fr',ita:'it',rus:'ru',hin:'hi',tur:'tr',ind:'id',tha:'th',vie:'vi',nld:'nl',dut:'nl',pol:'pl',fas:'fa',per:'fa'}
function lang(s){
 const key=String(s??'').trim().toLowerCase().split(/[-_]/)[0]
 return aliases[key]||key
}
function language(list,wanted){
 if(!wanted)return 1
 return !list?.length?0.5:Number(list.some(v=>lang(v)===lang(wanted)))
}

const arabicLabel=/(?:^|[^\p{L}\p{N}])(?:ar|ara|arabic|العربية|عربي|عربية|بالعربية)(?![\p{L}\p{N}])/iu
const partial=/\b(?:forced|signs|songs|commentary)\b|لافتات|أغاني/i
const normalized=s=>s.normalize('NFKC').replace(/[\u0640\u064b-\u065f]/g,'').replaceAll('_',' ')
function titleHint(title){
 const name=normalized(title).replace(/[.:-]+/g,' ')
 return !partial.test(name)&&!/\b(?:no|without)\s+(?:ar|ara|arabic)\b/i.test(name)&&
  (/\b(?:(?:ar|ara|arabic)\s*subs?(?:titles?)?|subs?(?:titles?)?\s*(?:ar|ara|arabic))\b/i.test(name)||
   /(?:مترجم|ترجمة)\s*(?:عربي|بالعربي|للعربي)/u.test(name)||
   /\[\s*(?:arabic|العربية|عربي)\s*\]/i.test(name))
}
function arabicEvidence(release,file){
 const list=release.episodeSubtitles?.length?release.episodeSubtitles:release.subtitles
 if(list?.some(v=>lang(v)==='ar'))return 'listed'
 if([file?.name,release.name,...(release.otherNames||[])].some(v=>v&&titleHint(v)))return 'title'
 if(release.forcedSubtitles?.some(v=>lang(v)==='ar'))return 'partial'
 return list?.length?'other':'unknown'
}
export function inspectSubtitles(media,header){
 const tracks=embeddedSubtitles(header)
 if(!tracks)return
 const arabic=tracks.map((t,i)=>({...t,id:i+1})).filter(({code,title})=>lang(code||'')==='ar'||
  (!code||/^(und|mul|unknown|unavailable)$/i.test(code))&&arabicLabel.test(normalized(title)))
 const dialogue=arabic.filter(t=>!t.forced&&!/\b(forced|commentary)\b/i.test(t.title)&&
  (!partial.test(t.title)||/\b(full|dialogue)\b|كامل/i.test(t.title)))
 if(dialogue.length){
  media.arabic='embedded'
  media.arabicTrackIds=dialogue.map(t=>t.id)
 }
 else if(arabic.length)media.arabic='partial'
 else if(tracks.every(t=>t.code&&!/^(und|mul|unknown|unavailable)$/i.test(t.code)))media.arabic='other'
}
const arabicCredit={embedded:1,listed:0.92,title:0.75,unknown:0.35,partial:0.15,other:0}

export function describe(release,file){
 const name=[file?.name,release.name].filter(Boolean).join(' ').replaceAll('_',' ')
 const height=name.match(/(?:^|[^\d])(?:(?:\d{3,4}x)(\d{3,4})|(\d{3,4})[pi]\b|(?:4k|uhd)\b)/i)
 const codec=name.match(/\b(?:[xh][ .-]?26[45]|hevc|avc|av1|vp9|vvc|h[ .-]?266|mpeg2)\b/i)?.[0].toLowerCase().replace(/[ .-]/g,'')
 return {resolution:height?Number(height[1]||height[2]||2160):null,
  codec:({x264:'h264',avc:'h264',x265:'hevc',h265:'hevc',h266:'vvc'})[codec]||codec||null,
  bytes:file?.length??release.bytes,audio:release.audio,subtitles:release.episodeSubtitles??release.subtitles,arabic:arabicEvidence(release,file)}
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
 const {resolution=1080,audio='ja',subtitles='ar',durationSeconds,
  codecs=['h264','hevc','av1','vp9','mpeg2'],maxBytes=Infinity}=preferences
 if(media.codec&&!codecs.includes(media.codec)||media.bytes>maxBytes)return null
 const target=durationSeconds>0&&media.bytes>0?media.bytes/durationSeconds:1024*1024
 // Limit the influence of a fast first piece when delivery falls off.
 const average=live.verifiedBps||0
 const sustained=Math.min(average,live.postHeaderBps??average,preferences.rateLimit||Infinity)
 const speed=Math.min(0.25*average+0.75*sustained,preferences.rateLimit||Infinity)
 const stats=trackerEvidence(live.tracker,live.providerTracker)
 const complete=live.state==='complete'
 const peers=live.peers||0
 const contributors=Math.min(peers,live.contributors||0)
 const responsive=contributors?1/(1+(live.startupMs??0)/4000):0
 const connectivity=0.05*clamp(Math.log2(1+peers)/3)+
  0.50*clamp(Math.log2(1+contributors)/2)+0.30*responsive+
  0.15*clamp(live.connectedFraction||0)
 const subtitleScore=lang(subtitles)==='ar'&&media.arabic?
  arabicCredit[media.arabic]:language(media.subtitles,subtitles)
 const factors={
  throughput:complete?1:clamp(Math.log2(1+speed/target)/2),
  connectivity:complete?1:connectivity,
  // Verified startup data carries more confidence than advertised pieces alone.
  availability:complete?1:0.75*clamp(live.coverage||0)+0.25*clamp((live.buffered||0)/Math.min(media.bytes||Infinity,2*target)),
  quality:preferences.adaptiveQuality ? (media.resolution?Math.min(1,media.resolution/2160):.45) :
   media.resolution?Math.min(media.resolution/resolution,resolution/media.resolution):0.45,
  language:(language(media.audio,audio)+5*subtitleScore)/6,
  history:clamp(live.history??.5),
  codec:media.codec?(media.codec==='h264'?1:0.9):0.5,
  size:media.bytes?1/(1+media.bytes/1073741824):0.5,
  tracker:stats?stats.confidence*stats.seeders/(stats.seeders+stats.leechers+1):0
 }
 const points=Object.fromEntries(Object.entries(weights).map(([k,w])=>[k,w*factors[k]]))
 // A fast header alone cannot qualify a high-bitrate encode. Allow headroom
 // for variable bitrate scenes and honor the configured download limit.
 const headroom=complete?Infinity:sustained/target
 return {score:Object.values(points).reduce((a,b)=>a+b,0),points,headroom,trackerSource:stats?.source??null}
}
