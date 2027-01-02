import {mkdir,readdir,readFile,writeFile,rename,unlink,rmdir,stat,lstat,utimes} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

// One manager per local player service, shared by playback, recovery and preload.
// Only a v1 hash and numeric torrent-wide piece indices ever reach the filesystem.
const hashName=/^[a-f0-9]{40}$/
const pieceName=/^(0|[1-9]\d*)\.piece$/
const metadataLimit=8*1024*1024
export function createPlaybackCache(root,limit=5e9){
 const entries=new Map()
 let bytes=0,queue=Promise.resolve(),loaded=false
 function run(fn){
  const task=queue.then(async()=>{
   if(!loaded)await load()
   return fn()
  })
  queue=task.catch(()=>{})
  return task
 }
 function entry(hash){
  return {hash,path:join(root,hash),pieces:new Map(),time:0,pins:0,meta:0,hint:0,discard:false}
 }
 async function load(){
  await mkdir(root,{recursive:true})
  if(!(await lstat(root)).isDirectory())throw Error('Invalid playback cache directory')
  entries.clear()
  bytes=0
  for(const dir of await readdir(root,{withFileTypes:true})){
   if(!dir.isDirectory()||!hashName.test(dir.name))continue
   const e=entry(dir.name)
   entries.set(e.hash,e)
   for(const item of await readdir(e.path,{withFileTypes:true})){
    if(!item.isFile())continue
    const name=item.name,path=join(e.path,name)
    if(name==='writing'){await unlink(path);continue}
    if(name==='match'){
     e.hint=(await stat(path)).size
     bytes+=e.hint
     if(e.hint<=8192)try{e.match=JSON.parse(await readFile(path,'utf8'))}catch{}
     continue
    }
    const piece=name.match(pieceName)
    if(!piece&&name!=='info')continue
    const {size,mtimeMs}=await stat(path)
    if(piece)e.pieces.set(+piece[1],size)
    else {e.meta=size;e.time=mtimeMs}
    bytes+=size
   }
  }
  loaded=true
  for(const e of entries.values())if(!e.meta||!e.pieces.size)await remove(e)
 }
 async function drop(e,i){
  const size=e.pieces.get(i)
  if(size===undefined)return
  await unlink(join(e.path,i+'.piece')).catch(err=>{if(err.code!=='ENOENT')throw err})
  bytes-=size
  e.pieces.delete(i)
 }
 async function remove(e){
  if(e.pins){e.discard=true;return}
  for(const i of e.pieces.keys())await drop(e,i)
  if(e.meta)await unlink(join(e.path,'info')).catch(err=>{if(err.code!=='ENOENT')throw err})
  if(e.hint)await unlink(join(e.path,'match')).catch(err=>{if(err.code!=='ENOENT')throw err})
  bytes-=e.meta+e.hint
  entries.delete(e.hash)
  await rmdir(e.path).catch(()=>{})
 }
 async function trim(extra=0){
  if(bytes+extra<=limit)return
  const old=[...entries.values()].filter(e=>!e.pins).sort((a,b)=>a.time-b.time)
  for(const e of old){
   await remove(e)
   if(bytes+extra<=limit)break
  }
 }
 async function save(e,name,data){
  const tmp=join(e.path,'writing')
  try{
   await writeFile(tmp,data,{flag:'wx'})
   await rename(tmp,join(e.path,name))
  }catch(err){
   await unlink(tmp).catch(()=>{})
   throw err
  }
 }
 function open(hash){
  if(!hashName.test(hash))throw Error('Invalid cache hash')
  return run(async()=>{
   let e=entries.get(hash)
   // A preloaded episode can share a pack with the current episode.
   if(e?.discard)return null
   if(!e){
    e=entry(hash)
    await mkdir(e.path,{recursive:true})
    if(!(await lstat(e.path)).isDirectory())throw Error('Invalid cache entry')
    entries.set(hash,e)
   }
   let metadata
   if(e.meta&&e.meta<=metadataLimit){
    const info=await readFile(join(e.path,'info')).catch(()=>null)
    if(info&&createHash('sha1').update(info).digest('hex')===hash)
     metadata=Buffer.concat([Buffer.from('d4:info'),info,Buffer.from('e')])
   }
   e.pins++
   let committed=false
   return {
    metadata,
    pieces:new Map(e.pieces),
    path:i=>join(e.path,i+'.piece'),
    invalidate:i=>run(async()=>{
     if(e.pins===1)await drop(e,i)
    }),
    commit:info=>run(async()=>{
     if(e.discard||!info||info.length>metadataLimit||info.length>limit)return
     if(!metadata&&(!e.meta||e.pins===1)){
      await trim(info.length-e.meta)
      if(bytes+info.length-e.meta>limit)return
      await save(e,'info',info)
      bytes+=info.length-e.meta
      e.meta=info.length
     }
     committed=true
     e.time=Date.now()
     await utimes(join(e.path,'info'),new Date(),new Date())
    }),
    put:(i,data)=>run(async()=>{
     if(!committed||e.discard||data.length>limit)return false
     const extra=data.length-(e.pieces.get(i)||0)
     await trim(extra)
     if(bytes+extra>limit)return false
     await save(e,i+'.piece',data)
     bytes+=data.length-(e.pieces.get(i)||0)
     e.pieces.set(i,data.length)
     return true
    }),
    close:store=>run(async()=>{
     e.pins--
     if(e.pins)return
     if(committed&&!e.discard&&store?.temp.size){
      // Once all readers are gone, retain the header and pieces nearest the
      // playback cursor instead of keeping only the beginning of a large file.
      const {first,cursor,chunkLength,path,temp}=store
      const rank=i=>i===first?-1:Math.abs(i-cursor)
      const candidates=[...new Set([...e.pieces.keys(),...temp])].sort((a,b)=>rank(a)-rank(b))
      const keep=new Set()
      let free=limit-bytes+[...e.pieces.values()].reduce((a,b)=>a+b,0)
      for(const i of candidates){
       const size=e.pieces.get(i)??Math.min(chunkLength,store.length-i*chunkLength)
       if(size<=free){free-=size;keep.add(i)}
      }
      for(const i of e.pieces.keys())if(!keep.has(i))await drop(e,i)
      for(const i of keep)if(temp.has(i)&&!e.pieces.has(i)){
       const size=Math.min(chunkLength,store.length-i*chunkLength)
       try{
        await rename(join(path,i+'.part'),join(e.path,i+'.piece'))
        e.pieces.set(i,size)
        bytes+=size
       }catch{} // Temporary storage can be on a different volume.
      }
     }
     if(e.discard||!e.meta||!e.pieces.size)await remove(e)
     await trim()
    })
   }
  })
 }
 return {
  open,
  // A routing hint is never evidence of playable data. The engine still checks
  // the info hash, rehashes cached pieces and selects the exact episode.
  remember:({aniId,episode},choice,result)=>run(async()=>{
   const {infoHash,name,group,batch,providerIds}=choice.release
   const e=entries.get(infoHash)
   if(!e?.meta||!e.pins||e.discard||!providerIds)return
   const hint={aniId,episode,name,group,batch,providerIds,movie:!!result.anime.movie,
    numbering:choice.numbering,resolution:choice.media.resolution,file:choice.file.name,history:result.history?.snapshot()}
   const data=Buffer.from(JSON.stringify(hint))
   if(data.length>8192||bytes+data.length-e.hint>limit)return
   await save(e,'match',data)
   bytes+=data.length-e.hint
   e.hint=data.length
   e.match=hint
  }),
  lookup:({aniId,episode},allowed,resolution,history)=>run(()=>{
   for(const e of entries.values())if(!e.discard)history?.restore(e.match?.history)
   for(const e of [...entries.values()].sort((a,b)=>b.time-a.time)){
    const h=e.match
    if(!e.meta||e.pins||e.discard||!e.pieces.size||history?.evidence({infoHash:e.hash}).cooling||h?.aniId!==aniId||h.episode!==episode||
       resolution&&h.resolution!==resolution||h.group!=null&&typeof h.group!=='string'||typeof h.name!=='string'||typeof h.file!=='string')continue
    const ids=allowed.filter(id=>Object.hasOwn(h.providerIds??{},id))
    if(!ids.length)continue
    const providerIds=Object.fromEntries(ids.map(id=>[id,h.providerIds[id]]))
    const release={name:h.name,infoHash:e.hash,batch:h.batch,group:h.group,providerIds,
     provider:ids[0],id:providerIds[ids[0]],cachedFile:h.file,fileMatch:true}
    return {cached:true,anime:{aniId,movie:h.movie},episode,numbering:h.numbering,total:1,releases:[release]}
   }
  }),
  newest:releases=>run(()=>releases.map(r=>entries.get(r.infoHash)).filter(e=>e?.meta&&!e.pins&&e.pieces.size)
   .sort((a,b)=>b.time-a.time)[0]?.hash),
  configure:budget=>run(async()=>{
   if(!Number.isSafeInteger(budget)||budget<0)throw RangeError('Invalid cache budget')
   limit=budget
   await trim()
   return bytes
  }),
  usage:()=>run(()=>bytes),
  clear:()=>run(async()=>{
   for(const e of entries.values())await remove(e)
   return bytes
  })
 }
}

// WebTorrent calls put only after hash verification. On reopen its regular
// verification pass reads existing pieces and treats missing ones as absent.
// Probe losers and over-budget chunks live only in the transient session.
export class PlaybackStore{
 constructor(size,{lease,path,torrent,register}){
  register(this)
  this.chunkLength=size
  this.lease=lease
  this.path=path
  this.torrent=torrent
  this.length=torrent.length
  this.temp=new Set()
  this.pending=new Set()
  this.active=false
  torrent.once('ready',()=>{
   for(const i of lease.pieces.keys())if(!torrent.bitfield.get(i))lease.invalidate(i).catch(()=>{})
  })
 }
 track(work){
  this.pending.add(work)
  work.finally(()=>this.pending.delete(work)).catch(()=>{})
  return work
 }
 async commit(file){
  this.first=Math.floor(file.offset/this.chunkLength)
  this.cursor=this.first
  await this.lease.commit(this.torrent.infoBuffer)
  this.active=true
  // Copy the verified header and already buffered data of the winning probe.
  const staged=[...this.temp]
  this.track((async()=>{
   for(const i of staged)await this.promote(i).catch(()=>{})
  })())
 }
 async promote(i){
  const path=join(this.path,i+'.part')
  const data=await readFile(path)
  if(await this.lease.put(i,data)){
   this.lease.pieces.set(i,data.length)
   this.temp.delete(i)
   await unlink(path).catch(()=>{})
  }
 }
 put(i,data,cb){
  this.track((async()=>{
   const staged=!this.active
   if(!staged&&await this.lease.put(i,data).catch(()=>false)){
    this.lease.pieces.set(i,data.length)
    return
   }
   await writeFile(join(this.path,i+'.part'),data)
   this.temp.add(i)
   if(staged&&this.active)await this.promote(i).catch(()=>{})
  })()).then(()=>cb(),cb)
 }
 get(i,opts,cb){
  if(typeof opts==='function'){cb=opts;opts={}}
  const read=async()=>{
   let data
   if(this.temp.has(i))data=await readFile(join(this.path,i+'.part')).catch(()=>null)
   if(!data){
    if(!this.lease.pieces.has(i))throw Error('Missing piece')
    data=await readFile(this.lease.path(i))
   }
   const start=opts?.offset||0
   return data.subarray(start,opts?.length?start+opts.length:undefined)
  }
  this.track(read()).then(data=>cb(null,data),cb)
 }
 close(cb){Promise.allSettled([...this.pending]).then(()=>cb())}
 destroy(cb){this.close(cb)}
}
