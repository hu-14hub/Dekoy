const {createAniRenaClient}=require('./anirena-client.cjs')
const {aliasesFor,classify}=require('./nyaa-discovery.cjs')
const {sharedMapping}=require('./episode-mapping.cjs')
const {createIdentityClient,normalize}=require('./media-identity.cjs')
const {episodeKey}=require('../media-sources.cjs')

function createAniRenaDiscovery({client=createAniRenaClient(),mapping=sharedMapping,identity=createIdentityClient()}={}){
 async function discover(value,{signal,onMapping,expand=false,resolution}={}){
  if(!episodeKey(value))throw RangeError('Invalid episode')
  const deadline=AbortSignal.timeout(6000)
  const combined=signal?AbortSignal.any([deadline,signal]):deadline
  combined.throwIfAborted()
  const {aniId,episode}=value
  const media=await identity(aniId,combined)
  const movie=media.format==='MOVIE'
  if(movie&&episode!==1)throw RangeError('Invalid movie episode')
  const ids=movie?{aniId,episode,movie}:await mapping.mapEpisode(value,{signal:combined})
  onMapping?.(ids)
  const titles=[...new Set(media.titles.filter(t=>t.trim()&&t.length<=190))]
  const aliases=aliasesFor(titles,ids)
  const [{matchEpisode},{describe}]=await Promise.all([import('./episode-matcher.mjs'),import('./release-score.mjs')])
  const candidates=new Map(),unique=new Map()
  let scanned=0,truncated=false
  const year=media.date?.slice(0,4)
  function check(name){
   if(!movie)name=name.replace(/([ ._-])cap[ií]tulo[ ._-]+(?=\d)/i,'$1Episode ')
   if(!movie&&year)name=name.replace('('+year+')',' ')
   const kind=classify(name,aliases,ids,movie,year)
   if(kind||movie||!/\b(?:batch|complete)\b/i.test(name))return kind
   // Only admit unnumbered packs with an exact title. Require a named file below.
   const stem=name.replace(/^(?:\[[^\]]+\]\s*)+/,'').replace(/\[[^\]]+\]/g,' ')
    .replace(/\b(?:batch|complete)\b/ig,'').trim()
   if(aliases.get(normalize(stem))==='full')return 'pack'
  }
  const queries=titles.slice(0,2)
  for(let index=0;index<queries.length;index++){
   const q=queries[index]
   const result=await client.search(q,combined)
   scanned+=result.scanned
   truncated||=result.scanned>=250
   if(!movie&&result.scanned>=250&&index===0){
    const target=ids.fileEpisode??ids.absoluteEpisode??episode
    queries.splice(1,0,q+' '+String(target).padStart(2,'0'))
   }
   for(const row of result.items){
    const kind=check(row.name)
    if(!kind)continue
    const batch=kind==='batch'||kind==='pack'
    const priority=(kind==='pack'?0:batch?2:4)+(resolution&&describe(row).resolution===resolution?1:0)
    candidates.set(row.id,{...row,batch,kind,priority})
   }
   if(!expand&&[...candidates.values()].some(row=>!row.batch))break
  }
  const sorted=[...candidates.values()].sort((a,b)=>b.priority-a.priority)
  const limit=expand?4:2
  truncated||=sorted.length>limit
  let failure
  for(const {id,name,batch,kind} of sorted.slice(0,limit)){
   try{
    const {files,infoHash}=await client.metadata(id,combined)
    const file=matchEpisode(files,{...ids,episode,movie,batch})
    if(!file||unique.has(infoHash))continue
    // A bare episode number is common inside a correctly titled season pack.
    const bare=/^(?:\[[^\]]+\]\s*)*(?:S\d+E|E|EP)?\d+(?:v\d+)?(?:[ ._-]|$)/i.test(file.name)
    if(!check(file.name)&&!(bare&&!movie&&kind!=='pack'))continue
    unique.set(infoHash,{id,name,infoHash,batch,fileMatch:true,fileCount:files.length,
     group:name.match(/^\[([^\]]+)\]/)?.[1],bytes:file.length})
   }catch(error){
    signal?.throwIfAborted()
    failure=error
    if(combined.aborted||error.status===429)break
   }
  }
  if(failure&&!unique.size)throw failure
  return {anime:{aniId,title:titles[0],movie},episode,numbering:ids,eid:ids.eid,
   scanned,truncated,releases:[...unique.values()]}
 }
 return {discover}
}
module.exports={createAniRenaDiscovery}
