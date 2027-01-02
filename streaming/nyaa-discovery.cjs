const {createNyaaClient}=require('./nyaa-client.cjs')
const {createEpisodeMapping}=require('./episode-mapping.cjs')
const {createIdentityClient,normalize}=require('./media-identity.cjs')
const {episodeKey}=require('../media-sources.cjs')

const seasonTag=/\b(?:season\s*(\d{1,2})|s(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+season)\b/i
const partTag=/\b(?:part|cour)\s*(\d{1,2})\b/i
function aliasesFor(titles,ids){
 const aliases=new Map()
 for(const title of titles){
  if(!title||title.length>190)continue
  const key=normalize(title)
  if(key)aliases.set(key,'full')
  const base=title.replace(seasonTag,'').replace(partTag,'').trim()
  if(base!==title&&normalize(base)&&ids.season)aliases.set(normalize(base),'base')
 }
 return aliases
}

// Match the complete title prefix, never an arbitrary substring of a spin-off.
function classify(name,aliases,ids,movie,year){
 const text=name.normalize('NFKC').replace(/^(?:\[[^\]]+\]\s*)+/,'')
  .replace(/\.(mkv|mp4|webm|m4v)$/i,'').replace(/_/g,' ')
 let kind,rest
 const maxLength=Math.max(...[...aliases.keys()].map(key=>key.length))
 for(const m of text.matchAll(/[\s.:\-[(]|$/g)){
  const prefix=normalize(text.slice(0,m.index))
  if(prefix.length>maxLength)break
  const alias=aliases.get(prefix)
  if(alias){kind=alias;rest=text.slice(m.index)}
 }
 if(!kind||/\b(?:trailer|recap|preview|sample|special|ova|oad|ncop|nced|extras?|bonus|pv)\d*\b/i.test(rest))return
 const clean=rest.replace(/\[(S\d{1,2})\]/gi,' $1 ').replace(/\[((?:S\d+E|E)?\d{1,5}(?:v\d+)?(?:-\d+)?)\]/gi,' $1 ')
  .replace(/\[[^\]]*\]/g,' ').replace(/^[\s.:\-]+/,'')
 if(movie){
  const date=clean.match(/^\(?((?:19|20)\d\d)\b/)
  if(date&&year&&date[1]!==year)return
  const suffix=clean.replace(/^\(?(?:19|20)\d\d\)?[\s.-]*/,'')
  if(ids.episode===1&&(!suffix||/^\(?(?:\d{3,4}p|BD|Blu[ -]?Ray|WEB|HEVC|AV1|x26[45]|Dual Audio)\b/i.test(suffix))&&
     !/\b(?:S\d+|E\d+|episode|season|part)\b/i.test(clean))return 'movie'
  return
 }
 const tag=clean.match(seasonTag)
 const explicit=clean.match(/^(?:s(\d{1,2})[ .-]*e|(\d{1,2})x)/i)
 const season=Number(explicit?.[1]||explicit?.[2]||tag?.slice(1).find(Boolean))
 if((tag||explicit)&&(!season||season!==(ids.season??1)))return
 if(tag&&explicit&&Number(tag.slice(1).find(Boolean))!==season)return
 const part=clean.match(partTag)
 if(part&&!aliases.has(normalize(text.slice(0,text.length-rest.length)+' Part '+part[1])))return
 const numbered=clean.replace(seasonTag,'').replace(partTag,'').replace(/^[\s.-]+/,'')
 const match=numbered.match(/^(?:(?:s\d{1,2}[ .-]*e|\d{1,2}x|ep(?:isode)?[ .-]*|e))?(\d{1,5})(?:v\d+)?(?!\d|p\b|\.\d)(?:\s*[-~]\s*(?:s\d{1,2})?e?(\d{1,5})(?!\d|p\b))?/i)
 if(!match)return
 const tail=numbered.slice(match[0].length)
 if(/^\s*(?:[+&]|E\d|-\s*S\d)|\b(?:S\d+E|E|episode\s*)\d+|^[a-z]/i.test(tail))return
 const targets=new Set()
 if(ids.fileEpisode!=null)targets.add(ids.fileEpisode)
 else{
  if(season)targets.add(ids.seasonEpisode??ids.episode)
  if(kind==='full'&&!season)targets.add(ids.episode)
  if(!season&&ids.absoluteEpisode!=null)targets.add(ids.absoluteEpisode)
 }
 for(const target of targets){
  if(match[2]){
   if(+match[1]<=target&&target<=+match[2])return 'batch'
  }else if(+match[1]===target)return 'episode'
 }
}

function createNyaaDiscovery({client=createNyaaClient(),mapping=createEpisodeMapping(),identity=createIdentityClient()}={}){
 async function discover(value,{signal,onMapping,expand=false}={}){
  if(!episodeKey(value))throw RangeError('Invalid episode')
  const deadline=AbortSignal.timeout(30000)
  const combined=signal?AbortSignal.any([deadline,signal]):deadline
  combined.throwIfAborted()
  const {aniId,episode}=value
  const media=await identity(aniId,combined)
  const movie=media.format==='MOVIE'
  const ids=movie?{aniId,episode}:await mapping.mapEpisode(value,{signal:combined})
  if(!movie)onMapping?.(ids)
  const titles=[...new Set(media.titles.filter(t=>t.trim()&&t.length<=190))]
  const aliases=aliasesFor(titles,ids)
  if(movie&&episode!==1)throw RangeError('Invalid movie episode')
  const queries=new Set()
  const pad=n=>String(n).padStart(2,'0')
  for(const title of titles.slice(0,2)){
   const base=title.replace(seasonTag,'').replace(partTag,'').trim()
   if(movie)queries.add(title)
   else{
    queries.add(title+' '+pad(ids.fileEpisode??episode))
    if(ids.season&&ids.seasonEpisode)queries.add(base+' S'+pad(ids.season)+'E'+pad(ids.seasonEpisode))
    if(ids.absoluteEpisode&&ids.absoluteEpisode!==episode)queries.add(base+' '+pad(ids.absoluteEpisode))
    if(expand)queries.add(base)
   }
  }
  const unique=new Map()
  let scanned=0,truncated=false
  for(const q of queries){
   combined.throwIfAborted()
   const result=await client.search(q,{signal:combined})
   scanned+=result.scanned
   truncated||=result.scanned>=75
   for(const row of result.items){
    const match=classify(row.name,aliases,ids,movie,media.date?.slice(0,4))
    if(match&&!unique.has(row.infoHash))unique.set(row.infoHash,{...row,batch:match==='batch'})
   }
   if(unique.size&&!expand)break
  }
  return {anime:{aniId,title:titles[0],movie},episode,numbering:ids,eid:ids.eid,
   scanned,truncated,releases:[...unique.values()]}
 }
 return {discover}
}
module.exports={createNyaaDiscovery,aliasesFor,classify}
