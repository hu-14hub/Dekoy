// Use AniList's media ID and the season-local AniDB key. TVDB's absolute
// episode number and season number often differ from the anime release.
const EpisodeSource=(()=>{
 // Load the local TVmaze fallback only when an episode list needs it.
 const bundled=new Set([21,101922,151807,154587,205909])
 let loading
 function ensureEpisodes(id){
  if(!bundled.has(id)||typeof episodeData!=='undefined')return
  if(!loading)loading=new Promise(resolve=>{
   const script=document.createElement('script')
   script.src='episodes-data.js'
   script.onload=script.onerror=()=>{
    loading=null
    script.remove()
    resolve()
   }
   document.head.append(script)
  })
  return loading
 }
 const localRows=id=>typeof episodeData==='undefined'?undefined:episodeData[id]
 const cache=new AniCache()
 const until=new Map()
 const day=86400000
 async function query(url,normalize){
  const host=new URL(url).host
  const {data}=await cache.run('episodes-v5:'+url,6*3600000,async()=>{
   if(until.get(host)>Date.now())throw new AniError('Cooling down',429)
   const res=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(6500)})
   if(res.status===429)until.set(host,AniError.reset(res.headers))
   if(!res.ok)throw new AniError('Episode lookup failed',res.status)
   return normalize(await res.json())
  })
  return data
 }
 function clean(text){
  return plain(text).replaceAll('&#39;',"'").replaceAll('`',"'").replace(/\s*Source: [^\n]+$/i,'').trim()
 }
 // Some feeds put Japanese titles in the English field.
 const englishTitle=name=>/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(name)?'':name
 function normalize(raw,id){
  if(Number(raw.mappings?.anilist_id)!==id)throw new Error('Mismatched anime')
  const entries={}
  for(const [key,e] of Object.entries(raw.episodes||{})){
   if(!/^[1-9]\d*$/.test(key)||!e||+key>10000)continue
   const title=englishTitle(clean(e.title?.en))
   const date=e.airdate||e.airDate
   if(date&&Date.parse(date)>Date.now()+day)continue
   entries[key]={
    prologue:key==='1'&&e.seasonNumber===0&&/^(?:episode\s*0+\b|prologue\b)/i.test(e.title?.en||''),
    name:/^(episode\s*\d+|complete movie|tba|tbd)$/i.test(title)?'':title,
    originalName:clean(e.title?.['x-jat']||e.title?.ja||e.title?.en),
    summary:clean(e.summary||e.overview),still:safeURL(e.image),
    minutes:Number(e.runtime||e.length)||undefined,
    date:/^\d{4}-\d\d-\d\d$/.test(date)?date:undefined,
    rating:Number(e.rating)>0&&Number(e.rating)<=10?Number(e.rating):undefined,
    season:Number(e.seasonNumber)||undefined,seasonEpisode:Number(e.episodeNumber)||undefined,
    absolute:Number(e.absoluteEpisodeNumber)||undefined,
    conflict:e.airdate&&e.airDate&&Math.abs(Date.parse(e.airdate)-Date.parse(e.airDate))>2*day
   }
  }
  // An inversion indicates conflicting broadcast orders. Do not reuse
  // TVDB stills or overviews for episodes on either side of the inversion.
  const list=Object.values(entries)
  for(let i=1;i<list.length;i++){
   if(list[i].absolute<list[i-1].absolute)list[i].conflict=list[i-1].conflict=true
  }
  for(const [key,row] of Object.entries(entries)){
   if(!row.conflict)continue
   row.still=''
   row.summary=clean(raw.episodes[key].summary)
   row.rating=undefined
  }
  const logoUrls=[]
  const imdb=raw.mappings.imdb_id
  if(/^tt[0-9]+$/.test(imdb))logoUrls.push('https://images.metahub.space/logo/medium/'+imdb+'/img')
  for(const image of raw.images||[]){
   if(image.coverType?.toLowerCase()!=='clearlogo')continue
   const url=safeURL(image.url)
   if(/^https:\/\/artworks\.thetvdb\.com\/.*\.(png|webp)$/i.test(url))logoUrls.push(url)
  }
  return {entries,mal:Number(raw.mappings.mal_id),tvdb:Number(raw.mappings.thetvdb_id),logoUrls}
 }
 const lookup=id=>query('https://api.ani.zip/mappings?anilist_id='+id,raw=>normalize(raw,id))
 async function maze(tvdb){
  if(!Number.isSafeInteger(tvdb)||tvdb<=0)return []
  const show=await query('https://api.tvmaze.com/lookup/shows?thetvdb='+tvdb,data=>{
   if(Number(data.externals?.thetvdb)!==tvdb||!Number.isSafeInteger(data.id))throw new Error('Mismatched TV series')
   return data.id
  })
  return query('https://api.tvmaze.com/shows/'+show+'/episodes',data=>data.map(e=>({
   name:englishTitle(clean(e.name)),summary:clean(e.summary),season:e.season,seasonEpisode:e.number,date:e.airdate,still:safeURL(e.image?.original),
   minutes:e.runtime,rating:e.rating?.average
  })))
 }
 const norm=name=>name?.toLowerCase().replace(/\b(the|her|his|a|an)\b/g,'').replace(/[^\p{L}\p{N}]/gu,'')
 function fillGaps(rows,others){
  for(const row of rows){
   if(row.still&&row.name&&row.summary&&!row.conflict)continue
   const exact=others.filter(ep=>row.name&&norm(row.name)===norm(ep.name))
   const matches=exact.length?exact:others.filter(ep=>row.date&&Math.abs(Date.parse(row.date)-Date.parse(ep.date))<=day)
   if(matches.length!==1||(!exact.length&&row.conflict))continue
   const match=matches[0]
   if(match.season&&match.seasonEpisode&&(row.conflict||!row.seasonEpisode)){
    row.season=match.season
    row.seasonEpisode=match.seasonEpisode
   }
   for(const key of ['name','summary','still','minutes','rating'])row[key]||=match[key]
   if(row.conflict&&match.still)row.alternate=match.still
   row.maze=true
  }
 }
 // Verified AniZip broadcast ranges for bundled rows without season fields.
 // Display only. Source lookup, progress and navigation keep the AniList-local key.
 const broadcastRanges={
  21:[[892,1085,21],[1086,1088,22]],
  101922:[[1,26,1]],151807:[[1,12,1]],154587:[[1,28,1]],205909:[[1,11,1]],
  113415:[[1,24,1]],16498:[[1,25,1]]
 }
 function displayNumber(c,ep,n){
  if(c.type==='Movie')return 'Movie'
  if(n>0&&!ep?.conflict){
   const season=ep?.season,number=ep?.seasonEpisode
   if(Number.isSafeInteger(season)&&season>0&&Number.isSafeInteger(number)&&number>0)
    return 'S'+season+' E'+number
   const range=broadcastRanges[c.aniId]?.find(([first,last])=>n>=first&&n<=last)
   if(range)return 'S'+range[2]+' E'+(n-range[0]+1)
  }
  return 'Episode '+n
 }
 function merge(c,mapping,arc){
  const known=localRows(c.aniId)||[]
  const first=episodeRanges[c.aniId]?.first||1
  if(arc)return known
  if(c.status==='NOT_YET_RELEASED')return []
  if(c.type==='Movie')return [{name:c.name,summary:c.description,minutes:c.duration,date:c.release,still:c.banner||(c.image!==c.cover?c.image:'')}]
  const entries=mapping?.entries||{}
  const streams=new Map()
  for(const stream of c.streams||[]){
   const match=/^Episode\s+(\d+)(?:\s*[-–:]\s*(.*))?$/i.exec(stream.name)
   if(!match||streams.has(+match[1]))continue
   streams.set(+match[1],{name:match[2],still:stream.still})
  }
  const keys=Object.keys(entries).map(Number)
  const total=c.nextEpisode?c.nextEpisode-1:c.episodes||Math.max(known.length?first+known.length-1:0,...keys)
  if(!total&&c.nextEpisode)return []
  if(!total)return [...streams].sort(([a],[b])=>a-b).map(([num,ep])=>({...ep,num,minutes:c.duration}))
  const base=entries[1]?.prologue||streams.has(0)&&(!streams.has(total)||/^Episode 00/i.test(entries[1]?.name))?0:1
  const minimum=Math.min(...streams.keys())
  const offset=streams.size===total&&minimum>1&&streams.has(minimum+total-1)?minimum:base
  return Array.from({length:total},(_,idx)=>{
   const local=known[idx+1-first]
   if(local)return {...local,maze:true}
   const entry=entries[idx+1]
   // AniList can return the first season's entire feed on a sequel.
   const candidate=streams.get(idx+offset)
   const stream=!entry?candidate:
    (norm(candidate?.name)===norm(entry.name)||(!entry.still&&!entry.absolute&&streams.size===total))?candidate:
    entry.absolute>total?streams.get(entry.absolute):null
   return {
    num:idx+base,season:entry?.conflict?undefined:entry?.season,
    seasonEpisode:entry?.conflict?undefined:entry?.seasonEpisode,conflict:entry?.conflict,name:englishTitle(stream?.name)||entry?.name,
    originalName:stream?.name||entry?.originalName,summary:entry?.summary,
    still:stream?.still||entry?.still,alternate:stream?.still?entry?.still:null,
    minutes:entry?.minutes||c.duration,date:entry?.date,rating:entry?.rating
   }
  })
 }
 async function load(c,arc){
  await ensureEpisodes(c.aniId)
  const known=localRows(c.aniId)
  if(arc||c.type==='Movie'||c.status==='NOT_YET_RELEASED'||
   (known&&!episodeRanges[c.aniId]&&known.length>=(c.nextEpisode?c.nextEpisode-1:c.episodes||known.length)))
   return merge(c,null,arc)
  const data=await lookup(c.aniId).catch(()=>null)
  if(!data&&known&&episodeRanges[c.aniId]&&!c.nextEpisode)return known.map((ep,n)=>({...ep,num:episodeRanges[c.aniId].first+n,maze:true}))
  const rows=merge(c,data,false)
  if(data?.tvdb&&rows.some(e=>!e.name||!e.summary||!e.still||e.conflict)){
   const extra=await maze(data.tvdb).catch(()=>[])
   if(extra.length)fillGaps(rows,extra)
  }
  for(const row of rows)if(!row.name&&row.originalName)row.name=row.originalName
  return rows
 }
 // AniSkip timings are release-specific. Ignore mismatched cuts and uncertain IDs.
 async function timings(id,episode,duration){
  if(!Number.isSafeInteger(episode)||episode<1||duration<300||!Number.isFinite(duration))return []
  const {mal}=await lookup(id)
  if(!Number.isSafeInteger(mal)||mal<1)return []
  const url='https://api.aniskip.com/v2/skip-times/'+mal+'/'+episode+'?types[]=op&types[]=ed&episodeLength=0'
  const rows=await query(url,data=>data.found&&Array.isArray(data.results)?data.results:[])
  const cues=[]
  for(const row of rows){
   const kind=row?.skipType==='op'?'intro':row?.skipType==='ed'?'outro':null
   const start=row?.interval?.startTime,end=row?.interval?.endTime
   if(!kind||![start,end,row.episodeLength].every(Number.isFinite)||
      Math.abs(row.episodeLength-duration)>12||start<0||end>duration+1||
      end-start<2||end-start>300||cues.some(c=>c.kind===kind))continue
   cues.push({kind,start:Math.round(start*1000)/1000,end:Math.min(duration,Math.round(end*1000)/1000)})
  }
  return cues
 }
 return {displayNumber,hasLocal:id=>bundled.has(id),load,normalize,merge,fillGaps,timings,logos:async id=>(await lookup(id)).logoUrls||[]}
})()
