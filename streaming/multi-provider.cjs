const {createDiscovery}=require('./release-discovery.cjs')
const {createAnimeToshoDiscovery}=require('./animetosho-discovery.cjs')
const {createNyaaDiscovery}=require('./nyaa-discovery.cjs')
const {createNekoBTDiscovery}=require('./nekobt-discovery.cjs')
const {createAniRenaDiscovery}=require('./anirena-discovery.cjs')
const {sharedMapping}=require('./episode-mapping.cjs')
const {createIdentityClient}=require('./media-identity.cjs')
const {ProviderError}=require('./json-client.cjs')
const {episodeKey}=require('../media-sources.cjs')

const extra=/(?:^|[\s._\[\]()-])(?:ova|oad|specials?|recap|bonus|ncop|nced|s0{1,2}[ ._-]*e)\d*(?=$|[\s._\[\]()-])/i

// Stable order for the native playback statistics bit mask.
const providerNames=Object.freeze({tsukihime:'TsukiHime',animetosho:'AnimeTosho',nyaa:'Nyaa',nekobt:'nekoBT',anirena:'AniRena'})
function validProviders(ids){
 return ids===undefined||Array.isArray(ids)&&ids.length>0&&ids.length<=Object.keys(providerNames).length&&
  new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&Object.hasOwn(providerNames,id))
}

function failure(error){
 const status=error?.name==='TimeoutError'?504:
  [404,409,429,502,503,504].includes(error?.status)?error.status:502
 return {status,retryAt:error?.retryAt||0}
}

// Keep provider IDs separate. Only the v1 info hash identifies the same torrent.
function merge(unique,source,row){
 if(typeof row.infoHash!=='string'||!/^[a-f0-9]{40}$/i.test(row.infoHash)||/^0+$/.test(row.infoHash))return false
 const key=row.infoHash.toLowerCase()
 const existing=unique.get(key)
 if(!existing){
  unique.set(key,{...row,infoHash:key,provider:source,providerIds:{[source]:row.id}})
  return true
 }
 existing.providerIds[source]??=row.id
 for(const field of ['group','bytes','fileCount','seeders','leechers','downloads'])existing[field]??=row[field]
 if(row.tracker&&(!existing.tracker||row.tracker.at>existing.tracker.at))existing.tracker=row.tracker
 if(row.name!==existing.name)existing.otherNames=[...new Set([...(existing.otherNames||[]),row.name])].slice(0,4)
 for(const field of ['audio','subtitles','forcedSubtitles']){
  if(row[field]?.length)existing[field]=[...new Set([...(existing[field]||[]),...row[field]])]
 }
 if(row.batch)existing.batch=true
 return true
}

function defaultSources(){
 // Share the AniZip and AniList queues across adapters, including in-flight reads.
 const mapping=sharedMapping,identity=createIdentityClient()
 return {
  tsukihime:createDiscovery(),
  animetosho:createAnimeToshoDiscovery({mapping,identity}),
  nyaa:createNyaaDiscovery({mapping,identity}),
  nekobt:createNekoBTDiscovery(),
  anirena:createAniRenaDiscovery({mapping,identity})
 }
}

// Explicitly supplied providers form a closed set (e.g. private test fixtures).
function createMultiProvider(sources=defaultSources()){
 const history=require('./stream-history.cjs').createHistory()
 const entries=Object.keys(providerNames).filter(key=>sources[key])
 if(!entries.length)throw RangeError('No discovery providers')
 // Indexer file lists are optional. Only accept a matching info hash and
 // always recheck the actual torrent files before opening a stream.
 async function fileHints(release,signal){
  for(const [provider,id] of Object.entries(release.providerIds)){
   if(!sources[provider]?.files)continue
   try{
    const rows=await sources[provider].files({...release,id},{signal})
    const files=rows.filter(f=>f.bytes>0&&typeof f.name==='string').map(f=>({
     name:f.name.split(/[\\/]/).at(-1),path:f.name,length:f.bytes,subtitles:f.subtitles
    }))
    if(files.length)return files
   }catch(error){
    signal?.throwIfAborted()
    if(error.status===429)continue
   }
  }
  return []
 }
 // Give the original providers their full search and sparse batch fallback.
 // During playback a pending RSS lookup can still rescue a failed selection.
 async function discover(value,opts={}){
  const {enabled,signal,opportunistic,excluded}=opts
  if(!validProviders(enabled))throw RangeError('Invalid provider selection')
  const ids=entries.filter(id=>!enabled||enabled.includes(id))
  if(!ids.includes('anirena')||ids.length===1)return collect(value,opts)
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  let ready
  const extra=collect(value,{...opts,enabled:['anirena'],
   signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal})
   .catch(error=>({error})).then(result=>ready=result)
  let main
  try{main=await collect(value,{...opts,enabled:ids.filter(id=>id!=='anirena')})}
  catch(error){
   signal?.throwIfAborted()
   const fallback=await extra
   signal?.throwIfAborted()
   if(fallback.error)throw error
   return {...fallback,partial:true,providers:{...error.providers,...fallback.providers}}
  }
  if(main.numbering?.specialTitles){cancel();return main}
  if(!ready&&opportunistic&&main.releases.some(row=>!excluded?.has(row.infoHash))){
   Object.defineProperties(main,{late:{value:extra},cancel:{value:cancel}})
   return main
  }
  const other=await extra
  signal?.throwIfAborted()
  if(other.error){
   main.providers.anirena=failure(other.error)
   main.partial=true
   return main
  }
  const unique=new Map(main.releases.map(row=>[row.infoHash,row]))
  for(const row of other.releases){
   if(unique.has(row.infoHash))main.duplicates++
   merge(unique,'anirena',row)
  }
  return {...main,numbering:main.numbering??other.numbering,anime:{...other.anime,...main.anime},
   providers:{...main.providers,...other.providers},total:unique.size,releases:[...unique.values()],
   scanned:main.scanned+other.scanned,truncated:main.truncated||other.truncated}
 }
 async function collect(value,{signal,expand=false,enabled,movie=false,resolution,report}={}){
  if(!validProviders(enabled))throw RangeError('Invalid provider selection')
  const selected=entries.filter(id=>!enabled||enabled.includes(id))
  if(!selected.length)throw RangeError('No enabled providers')
  const animetosho=selected.includes('animetosho')?sources.animetosho:null
  if(!episodeKey(value))throw RangeError('Invalid episode')
  signal?.throwIfAborted()
  const deadline=AbortSignal.timeout(25000)
  const combined=signal?AbortSignal.any([signal,deadline]):deadline
  // Each adapter owns its mapping even if its downstream feed fails.
  const mappings={}
  const results=await Promise.all(selected.map(async source=>{
   const began=performance.now()
   try{
    const data=await sources[source].discover(value,{signal:combined,expand,resolution,
     onMapping:ids=>{
      mappings[source]=ids
      if(ids?.aniId===value.aniId&&ids.episode===value.episode)report?.(source,null,mappings)
     }})
    if(data.anime?.aniId!=null&&data.anime.aniId!==value.aniId||
       data.episode!=null&&data.episode!==value.episode||!Array.isArray(data.releases)){
     delete mappings[source]
     throw new ProviderError('Mismatched provider response.')
    }
    mappings[source]??=data.numbering
    history.provider(source,performance.now()-began,data.releases.length>0)
    report?.(source,data,mappings)
    return {source,data}
   }catch(error){
    if(!combined.aborted)history.provider(source,performance.now()-began,null)
    return {source,error:failure(error)}
   }
  }))
  signal?.throwIfAborted()
  const numbering=mappings.animetosho??mappings.nyaa??mappings.nekobt??mappings.anirena
  const providers={},unique=new Map(),anime={aniId:value.aniId}
  // A missing movie flag from the first indexer must not override a known film.
  if(value.episode===1&&(movie||numbering?.movie))anime.movie=true
  let scanned=0,truncated=false,duplicates=0,eid
  const errors=[]
  for(const {source,data,error} of results){
   if(error){
    errors.push(error)
    providers[source]=error
    continue
   }
   // anime.id remains the TsukiHime ID. nekoBT has a separate namespace.
   if(source==='nekobt')anime.nekobtId=data.anime?.id
   if(source==='tsukihime'&&data.anime?.id!=null)anime.id=data.anime.id
   for(const key of ['title','movie','aid']){
    if(data.anime?.[key]!=null)anime[key]??=data.anime[key]
   }
   eid??=data.eid
   scanned+=data.scanned??0
   truncated||=!!data.truncated
   let accepted=0
   for(const row of data.releases){
    // Some regular episode buckets contain mislabeled season-zero recaps.
    if(numbering?.specialTitles){
     if(source!=='animetosho')continue
    }else if(value.episode>0&&extra.test(row.name))continue
    const before=unique.size
    if(!merge(unique,source,row))continue
    accepted++
    if(unique.size===before)duplicates++
   }
   providers[source]={status:200,scanned:data.scanned,accepted,truncated:data.truncated}
  }
  if(errors.length===results.length){
   const retryAt=Math.max(...errors.map(e=>e.retryAt))
   const status=errors.some(e=>e.status===429)?429:errors.find(e=>e.status!==404)?.status??404
   throw Object.assign(new ProviderError('Release discovery unavailable.',status,retryAt),{providers})
  }
  // An episode feed can be empty even when a full season is indexed by aid.
  let expanded=false
  const originalCount=[...unique.values()].filter(row=>row.provider!=='anirena').length
  if((originalCount<=2||expand)&&numbering?.aid&&!numbering.specialTitles&&animetosho?.batches&&
     [200,404,504].includes(providers.animetosho.status)&&!anime.movie){
   expanded=true
   try{
    // An exhausted episode deadline must not cancel a separate series lookup.
    const timeout=AbortSignal.timeout(unique.size?4000:30000)
    const batchSignal=signal?AbortSignal.any([signal,timeout]):timeout
    const rows=await animetosho.batches(numbering,batchSignal)
    for(const row of rows){
     const before=unique.size
     if(extra.test(row.name)||!merge(unique,'animetosho',row))continue
     if(unique.size===before)duplicates++
     providers.animetosho.batches=(providers.animetosho.batches||0)+1
     providers.animetosho.accepted=(providers.animetosho.accepted||0)+1
     providers.animetosho.scanned=(providers.animetosho.scanned||0)+1
     scanned++
    }
   }catch(error){
    signal?.throwIfAborted()
    providers.animetosho.batchError=failure(error)
    errors.push(providers.animetosho.batchError)
   }
  }
  // Avoid delaying normal searches. For sparse feeds, use available indexers'
  // file metadata to prioritize a verified match over unconfirmed batches.
  const sparse=[...unique.values()].filter(r=>!r.batch)
  if(expanded&&sparse.length&&sparse.length<=2){
   const {matchEpisode}=await import('./episode-matcher.mjs')
   const timer=AbortSignal.any([combined,AbortSignal.timeout(3000)])
   await Promise.all(sparse.map(async release=>{
    const files=await fileHints(release,timer).catch(()=>[])
    if(!files.length)return // WebTorrent supplies the authoritative file list.
    const matched=matchEpisode(files,{...numbering,episode:value.episode,movie:anime.movie})
    release.fileMatch=!!matched
    if(matched?.subtitles?.length)release.episodeSubtitles=matched.subtitles
   }))
  }
  signal?.throwIfAborted()
  return {anime,expanded,episode:value.episode,eid,numbering,providers,partial:errors.length>0,
   total:unique.size,scanned,truncated,duplicates,releases:[...unique.values()]}
 }
 // Playback consumes verified snapshots as providers finish. Metadata-only
 // callers still get the complete, deterministically ordered result.
 async function progressive(value,opts={}){
  const {signal,excluded,enabled,cache,resolution}=opts
  if(!episodeKey(value)||!validProviders(enabled))throw RangeError('Invalid discovery request')
  signal?.throwIfAborted()
  const controller=new AbortController()
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  const allowed=entries.filter(id=>!enabled||enabled.includes(id))
  const rows=new Map(),completed=new Map()
  let wake=Promise.withResolvers(),finished=false,last
  const cancel=()=>controller.abort()
  function publish(result){
   last=result
   wake.resolve()
  }
  function report(source,data,mappings){
   if(data)completed.set(source,data)
   const numbering=mappings.animetosho??mappings.nyaa??mappings.anirena??mappings.nekobt
   // Never guess local numbering while an episode map is still pending.
   if(!numbering&&!opts.movie&&!data?.anime?.movie&&allowed.some(id=>!completed.has(id)))return
   if(numbering?.specialTitles)return
   rows.clear()
   const anime={aniId:value.aniId,movie:!!opts.movie}
   for(const id of allowed){
    const part=completed.get(id)
    if(!part)continue
    if(part.anime?.movie)anime.movie=true
    for(const row of part.releases){
     if(value.episode>0&&extra.test(row.name))continue
     merge(rows,id,row)
    }
   }
   const releases=[...rows.values()].filter(r=>!excluded?.has(r.infoHash))
   if(releases.length)publish({episode:value.episode,anime,numbering,releases,total:releases.length})
  }
  collect(value,{...opts,signal:combined,report}).then(data=>{
   finished=true
   publish(data)
  },error=>{
   finished=true
   publish({error})
  })
  async function next(){
   if(!last&&finished)return
   await wake.promise
   signal?.throwIfAborted()
   const result=last
   last=undefined
   wake=Promise.withResolvers()
   if(result.error)throw result.error
   return result
  }
  try{
   const cached=await cache?.lookup?.(value,allowed,resolution,history).catch(()=>null)
   signal?.throwIfAborted()
   const first=cached&&!excluded?.has(cached.releases[0].infoHash)?cached:await next()
   return {...first,next,cancel,history}
  }catch(error){cancel();throw error}
 }
 return {discover,progressive}
}
module.exports={createMultiProvider,providerNames,validProviders}
