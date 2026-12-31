import WebTorrent from 'webtorrent'
import DiskStore from 'fs-chunk-store'
import {PlaybackStore} from './playback-cache.mjs'
import {createNetwork} from './peer-network.mjs'
import {mkdir,mkdtemp,readdir,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Readable,Transform} from 'node:stream'

// Never use a path supplied by torrent metadata as a Windows filename.
class SessionStore extends DiskStore {
 constructor(size,{path,files}){
  super(size,{path,files:files.map(({length},i)=>({length,path:i+'.part'}))})
 }
}

async function removeParts(dir){
 for(const item of await readdir(dir,{withFileTypes:true})){
  if(item.isFile()&&/^\d+\.part$/.test(item.name))await unlink(join(dir,item.name))
 }
 await rmdir(dir)
}

async function prepare(root){
 await mkdir(root,{recursive:true})
 // A Windows job termination can bypass normal Node shutdown.
 for(const entry of await readdir(root,{withFileTypes:true})){
  const match=/^session-(\d+)-[A-Za-z0-9]{6}$/.exec(entry.name)
  if(!match||!entry.isDirectory())continue
  try{process.kill(Number(match[1]),0)}
  catch(e){
   if(e.code==='ESRCH')await removeParts(join(root,entry.name)).catch(()=>{})
  }
 }
}

export function createTorrentEngine({
 root=join(tmpdir(),'Dekoy-Torrents'),discovery=true,trackers=[],downloadLimit=-1,
 metadataMs=30000,stallMs=45000,idleMs=120000,maxSessions=4,cache,network,preloading=false
}={}){
 const scheduler=network??createNetwork()
 if(!discovery&&trackers.some(t=>!/^http:\/\/127\.0\.0\.1:\d+\/announce$/.test(t)))
  throw Error('Expected loopback trackers')
 const sessions=new Map()
 let closed=false,prepared
 function open(release,{signal,peers=[]}={}){
  signal?.throwIfAborted()
  const hash=release?.infoHash
  if(typeof hash!=='string'||!/^[a-f\d]{40}$/i.test(hash)||/^0+$/.test(hash))throw Error('Invalid info hash')
  const id=hash.toLowerCase()
  if(closed)throw Error('Engine closed')
  if(!discovery&&peers.some(peer=>!/^127\.0\.0\.1:\d{1,5}$/.test(peer)))throw Error('Expected loopback peers')
  if(sessions.has(id))throw Error('Torrent already active')
  if(sessions.size>=maxSessions)throw Error('Torrent capacity reached')
  const session=new Session(id,{root,discovery:discovery&&release.private!==true,trackers,downloadLimit,metadataMs,stallMs,idleMs,cache,
   scheduler,preloading,pool:discovery&&!trackers.length&&release.private!==true?network:null,
   signal,peers,prepared:prepared??=prepare(root),release:()=>sessions.delete(id)})
  sessions.set(id,session)
  return session
 }
 return {open,maxSessions,get size(){return sessions.size},async close(){
  closed=true
  return Promise.all([...sessions.values()].map(s=>s.stop()))
 }}
}

class Session {
 #client
 #schedule
 #torrent
 #dir
 #lease
 #store
 #file
 #options
 #tracker=null
 #timer
 #lastProgress
 #lastUse
 #consumer
 #held=false
 #resumeStart
 #demand
 #controller=new AbortController()
 #ready=Promise.withResolvers()
 #done=Promise.withResolvers()
 #initializing
 #abort=()=>this.stop(this.#options.signal.reason)
 #fail=error=>{this.stop(error)}
 constructor(hash,options){
  this.timings={}
  this.infoHash=hash
  this.#options=options
  this.ready=this.#ready.promise
  this.done=this.#done.promise
  this.ready.catch(()=>{})
  this.state='connecting'
  options.signal?.addEventListener('abort',this.#abort,{once:true})
  this.#timer=setTimeout(()=>this.stop(Error('Metadata timeout')),options.metadataMs)
  this.#initializing=this.#start().catch(this.#fail)
 }
 async #start(){
  const o=this.#options
  await o.prepared
  if(this.#controller.signal.aborted)return
  this.#dir=await mkdtemp(join(o.root,'session-'+process.pid+'-'))
  this.#lease=await o.cache?.open(this.infoHash).catch(()=>null)
  if(this.#controller.signal.aborted)return
  const client=this.#client=o.pool?.acquire(o.downloadLimit)??new WebTorrent({
   torrentPort:o.discovery?0:{host:'127.0.0.1',port:0},
   dht:o.discovery,tracker:o.trackers.length>0,utPex:o.discovery,lsd:false,
   natUpnp:false,natPmp:false,utp:false,webSeeds:false,maxConns:40,downloadLimit:o.downloadLimit
  })
  client.on('error',this.#fail)
  const torrent=this.#torrent=client.add(this.#lease?.metadata||this.infoHash,{
   path:this.#dir,store:this.#lease?PlaybackStore:SessionStore,storeCacheSlots:2,deselect:true,
   storeOpts:{lease:this.#lease,register:store=>{this.#store=store}},
   strategy:'sequential',announce:o.trackers,...(!o.discovery?{private:true}:{})
  })
  torrent.on('error',this.#fail)
  this.#schedule=o.scheduler.manage(torrent,o.preloading)
  torrent.once('wire',()=>{this.timings.peer=performance.now()})
  torrent.once('metadata',()=>{
   this.timings.metadata=performance.now()
   // A bare hash can reveal its private flag only after a metadata exchange.
   // Do not continue with public discovery or previously attached PEX wires.
   if(o.discovery&&torrent.info?.private&&torrent.discovery?.dht)
    this.stop(Error('Private torrent requires private discovery'))
  })
  // A large local hash check is progress, not a peer metadata timeout.
  torrent.on('verified',()=>{
   this.timings.verified??=performance.now()
   if(this.state==='downloading')this.timings.networkPiece??=performance.now()
   this.#lastProgress=Date.now()
   if(this.state==='connecting')this.#timer.refresh()
  })
  torrent.once('infoHash',()=>{
   // Discovery is created immediately after infoHash or the listening event.
   // Observe normal announces only, without extra tracker scrapes.
   const watch=()=>queueMicrotask(()=>{
    torrent.discovery?.tracker?.on('update',({complete,incomplete})=>{
     if([complete,incomplete].every(n=>Number.isSafeInteger(n)&&n>=0))
      this.#tracker={seeders:complete,leechers:incomplete,at:Date.now()}
    })
   })
   if(client.listening)watch()
   else client.once('listening',watch)
   try{for(const peer of o.peers)torrent.addPeer(peer)}catch(e){this.stop(e)}
  })
  torrent.once('ready',()=>{
   if(this.#controller.signal.aborted)return
   clearTimeout(this.#timer)
   this.state='ready'
   this.#lastProgress=this.#lastUse=Date.now()
   let disconnectedAt
   this.#timer=setInterval(()=>{
    const now=Date.now()
    // Allow brief reconnects. A slow connected peer still gets the full stall window.
    if(torrent.numPeers||!this.#file)disconnectedAt=undefined
    else disconnectedAt??=now
    if(now-this.#lastUse>o.idleMs)this.stop(Error('Session idle'))
    else if(!this.#held&&this.#file&&!this.#file.done&&!this.#cachedTail()&&(
     now-this.#lastProgress>o.stallMs||
     (disconnectedAt!==undefined&&now-Math.max(disconnectedAt,this.#lastProgress)>=12000)
    ))this.stop(Error('Download stalled'))
   },Math.max(50,Math.min(1000,o.idleMs,o.stallMs)))
   this.#ready.resolve(torrent.files.map(({name,path,length},index)=>({index,name,path,length})))
  })
 }
 get verifying(){
  return this.state==='connecting'&&this.#lease?.metadata&&Date.now()-this.#lastProgress<3000
 }
 #cachedTail(){
  if(this.#resumeStart==null)return false
  const from=Math.min(this.#demand??Infinity,this.#resumeStart)
  return this.stats(from).buffered===this.#file.length-from
 }
 async retain(){
  await this.#store?.commit(this.#file).catch(()=>{})
 }
 select(index,prefixBytes,resumeFraction){
  if(this.state!=='ready'||!Number.isSafeInteger(index))throw Error('Expected ready torrent and file index')
  const file=this.#torrent.files[index]
  if(!file?.length)throw Error('Invalid file')
  this.#file=file
  this.#lastProgress=this.#lastUse=Date.now()
  if(resumeFraction>0&&resumeFraction<1&&!prefixBytes){
   const t=this.#torrent
   const piece=offset=>Math.floor((file.offset+offset)/t.pieceLength)
   const pos=Math.floor(file.length*resumeFraction)
   this.#resumeStart=pos
   // MPV reads the container first, then seeks using its exact media index.
   // Don't queue the entire skipped interval while it is opening.
   t.select(piece(0),piece(Math.min(file.length-1,256*1024-1)),1)
   t.select(piece(Math.max(0,pos-t.pieceLength)),piece(file.length-1),0)
   t.critical(piece(pos),piece(Math.min(file.length-1,pos+2*t.pieceLength)))
  }else if(prefixBytes){
   const t=this.#torrent
   t.select(Math.floor(file.offset/t.pieceLength),Math.floor((file.offset+Math.min(file.length,prefixBytes)-1)/t.pieceLength),0)
  }else{
   const t=this.#torrent,first=Math.floor(file.offset/t.pieceLength)
   // WebTorrent validates an untested wire from the END of its selection.
   // Isolate the first missing container piece before opening the full range.
   if(t.bitfield.get(first))file.select(0)
   else{
    t.select(first,first,0)
    const expand=i=>{
     if(i!==first)return
     t.off('verified',expand)
     if(!t.destroyed&&!this.#held)file.select(0)
    }
    t.on('verified',expand)
   }
  }
  this.state='downloading'
 }
 // A prepared episode must not continue downloading the whole file while
 // the viewer is still watching the current one.
 hold(held){
  if(this.state!=='downloading'||this.#held===held)return
  this.#held=held
  this.#schedule?.hold(held)
  this.#lastProgress=this.#lastUse=Date.now()
  this.#file.deselect()
  if(!held)this.#file.select(0)
 }
 // Measure the selected file only. A peer bitfield advertises pieces, it
 // cannot prove delivery. Count locally verified bytes separately.
 availability(){
  const t=this.#torrent,f=this.#file
  if(!f||!t||t.destroyed)throw Error('No active file')
  let verified=0,available=0
  const end=f.offset+f.length
  for(let i=Math.floor(f.offset/t.pieceLength);i*t.pieceLength<end;i++){
   const bytes=Math.min(end,(i+1)*t.pieceLength)-Math.max(f.offset,i*t.pieceLength)
   if(t.bitfield.get(i)){
    verified+=bytes
    available+=bytes
   }else if(t.wires.some(w=>w.peerPieces?.get(i)))available+=bytes
  }
  // Only count current wires with recent payload, not idle handshakes.
  const contributors=t.wires.filter(w=>w.downloaded>0&&w.downloadSpeed()>0).length
  return {verified,available,contributors,coverage:available/f.length,tracker:this.#tracker&&{...this.#tracker}}
 }
 touch(fraction){
  this.#lastUse=Date.now()
  if(this.#store&&this.#file&&fraction>=0&&fraction<1)
   this.#store.cursor=Math.floor((this.#file.offset+this.#file.length*fraction)/this.#store.chunkLength)
 }
 waitForPiece(signal){
  const t=this.#torrent
  if(!t||t.destroyed||signal.aborted)return Promise.resolve()
  return new Promise(resolve=>{
   const done=()=>{
    clearTimeout(timer)
    t.off('verified',done)
    signal.removeEventListener('abort',done)
    resolve()
   }
   const timer=setTimeout(done,75)
   t.once('verified',done)
   signal.addEventListener('abort',done,{once:true})
  })
 }
 prioritize(offset,length){
  const f=this.#file,t=this.#torrent
  if(!f||!t||t.destroyed)throw Error('No active file')
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||offset+length>f.length)
   throw RangeError('Invalid priority range')
  const first=Math.floor((f.offset+offset)/t.pieceLength)
  const last=Math.floor((f.offset+offset+length-1)/t.pieceLength)
  this.#schedule?.focus(first,Math.min(first+2,last))
  t.critical(first,Math.min(first+31,last))
 }
 stats(offset=0){
  const t=this.#torrent,f=this.#file
  if(!Number.isSafeInteger(offset)||offset<0||offset>(f?.length||0))throw RangeError('Invalid offset')
  const active=t&&!t.destroyed
  let buffered=0
  if(active&&f){
   const start=f.offset+offset
   for(let i=Math.floor(start/t.pieceLength);i*t.pieceLength<f.offset+f.length&&t.bitfield.get(i);i++){
    buffered=Math.min((i+1)*t.pieceLength,f.offset+f.length)-start
   }
  }
  return {state:active&&f?.done?'complete':this.state,peers:active?t.numPeers:0,
   bytesPerSecond:active?t.downloadSpeed:0,downloaded:active&&f?f.downloaded:0,
   length:f?.length||0,buffered,tracker:this.#tracker&&{...this.#tracker}}
 }
 // One active consumer. A seek supersedes the previous range, while the
 // low-priority selection keeps downloading the rest of this file.
 read(start=0,end=this.#file?.length-1,windowBytes){
  const f=this.#file,t=this.#torrent
  if(!f||this.#controller.signal.aborted)throw Error('No active file')
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=f.length)
   throw RangeError('Invalid byte range')
  this.#consumer?.destroy()
  this.#lastUse=Date.now()
  this.#demand=start
  const first=Math.floor((f.offset+start)/t.pieceLength)
  const last=Math.floor((f.offset+end)/t.pieceLength)
  this.#schedule?.focus(first,Math.min(first+2,last))
  t.critical(first,Math.min(first+2,last))
  // WebTorrent's file iterator makes a high-priority stream selection.
  // Its end=0 convention means EOF, so explicitly bound the final chunk.
  // Use bounded high-priority selections. Each new HTTP range (including a
  // seek) cancels the old iterator without dropping verified background data.
  let segment
  async function* windows(){
   for(let offset=start;offset<=end;){
    const lastByte=Math.min(end,offset+windowBytes()-1)
    segment=f.createReadStream({start:offset,end:lastByte||1})
    for await(const chunk of segment)yield chunk
    offset=lastByte+1
   }
  }
  const source=windowBytes?Readable.from(windows(),{objectMode:false}):f.createReadStream({start,end:end||1})
  let left=end-start+1
  const stream=new Transform({
   transform:(chunk,encoding,cb)=>{
    this.#lastUse=Date.now()
    const slice=chunk.subarray(0,left)
    left-=slice.length
    this.#demand=end-left+1
    cb(null,slice)
   },
   flush:cb=>cb(left?Error('Incomplete torrent range'):null)
  })
  this.#consumer=stream
  source.once('error',err=>stream.destroy(err))
  source.pipe(stream)
  stream.once('close',()=>{
   segment?.destroy()
   source.destroy()
   if(this.#consumer===stream){
    this.#consumer=null
    this.#demand=undefined
   }
   this.#lastUse=Date.now()
  })
  return stream
 }
 stop(reason){
  if(this.#controller.signal.aborted)return this.done
  this.state='stopping'
  clearTimeout(this.#timer)
  this.#options.signal?.removeEventListener('abort',this.#abort)
  this.#controller.abort(reason)
  this.#consumer?.destroy()
  this.#ready.reject(this.#controller.signal.reason)
  this.#cleanup(reason)
  return this.done
 }
 async #cleanup(reason){
  let cleanupError
  try{
   await this.#initializing
   if(this.#client&&!this.#client.destroyed){
    if(this.#options.pool)await this.#options.pool.release(this.#client,this.#torrent)
    else await new Promise(resolve=>this.#client.destroy(resolve))
    this.#client.off('error',this.#fail)
   }
   this.#schedule=null
   await this.#lease?.close(this.#store).catch(err=>{cleanupError=err})
   if(this.#dir)await removeParts(this.#dir)
  }catch(e){cleanupError=e}
  this.#client=this.#torrent=this.#file=this.#lease=this.#store=null
  this.state=reason||cleanupError?'failed':'stopped'
  this.#options.release()
  this.#done.resolve({reason,cleanupError})
 }
}
