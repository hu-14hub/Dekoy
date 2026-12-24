import WebTorrent from 'webtorrent'
import DiskStore from 'fs-chunk-store'
import {mkdir,mkdtemp,readdir,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Transform} from 'node:stream'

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
 metadataMs=30000,stallMs=45000,idleMs=120000,maxSessions=4
}={}){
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
  const session=new Session(id,{root,discovery,trackers,downloadLimit,metadataMs,stallMs,idleMs,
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
 #torrent
 #dir
 #file
 #options
 #tracker=null
 #timer
 #lastProgress
 #lastUse
 #consumer
 #controller=new AbortController()
 #ready=Promise.withResolvers()
 #done=Promise.withResolvers()
 #initializing
 #abort=()=>this.stop(this.#options.signal.reason)
 #fail=error=>{this.stop(error)}
 constructor(hash,options){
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
  if(this.#controller.signal.aborted)return
  const client=this.#client=new WebTorrent({
   torrentPort:o.discovery?0:{host:'127.0.0.1',port:0},
   dht:o.discovery,tracker:o.trackers.length>0,lsd:false,
   natUpnp:false,natPmp:false,utp:false,webSeeds:false,maxConns:40,downloadLimit:o.downloadLimit
  })
  client.on('error',this.#fail)
  const torrent=this.#torrent=client.add(this.infoHash,{
   path:this.#dir,store:SessionStore,storeCacheSlots:2,deselect:true,
   strategy:'sequential',announce:o.trackers,...(!o.discovery?{private:true}:{})
  })
  torrent.on('error',this.#fail)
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
   torrent.on('verified',()=>{this.#lastProgress=Date.now()})
   let disconnectedAt
   this.#timer=setInterval(()=>{
    const now=Date.now()
    // Allow brief reconnects. A slow connected peer still gets the full stall window.
    if(torrent.numPeers||!this.#file)disconnectedAt=undefined
    else disconnectedAt??=now
    if(now-this.#lastUse>o.idleMs)this.stop(Error('Session idle'))
    else if(this.#file&&!this.#file.done&&(
     now-this.#lastProgress>o.stallMs||
     (disconnectedAt!==undefined&&now-Math.max(disconnectedAt,this.#lastProgress)>=12000)
    ))this.stop(Error('Download stalled'))
   },Math.max(50,Math.min(1000,o.idleMs,o.stallMs)))
   this.#ready.resolve(torrent.files.map(({name,path,length},index)=>({index,name,path,length})))
  })
 }
 select(index){
  if(this.state!=='ready'||!Number.isSafeInteger(index))throw Error('Expected ready torrent and file index')
  const file=this.#torrent.files[index]
  if(!file?.length)throw Error('Invalid file')
  this.#file=file
  this.#lastProgress=this.#lastUse=Date.now()
  file.select(0)
  this.state='downloading'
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
 touch(){
  this.#lastUse=Date.now()
 }
 prioritize(offset,length){
  const f=this.#file,t=this.#torrent
  if(!f||!t||t.destroyed)throw Error('No active file')
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||offset+length>f.length)
   throw RangeError('Invalid priority range')
  const first=Math.floor((f.offset+offset)/t.pieceLength)
  const last=Math.floor((f.offset+offset+length-1)/t.pieceLength)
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
 read(start=0,end=this.#file?.length-1){
  const f=this.#file,t=this.#torrent
  if(!f||this.#controller.signal.aborted)throw Error('No active file')
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=f.length)
   throw RangeError('Invalid byte range')
  this.#consumer?.destroy()
  this.#lastUse=Date.now()
  const first=Math.floor((f.offset+start)/t.pieceLength)
  const last=Math.floor((f.offset+end)/t.pieceLength)
  t.critical(first,Math.min(first+2,last))
  // WebTorrent's file iterator makes a high-priority stream selection.
  // Its end=0 convention means EOF, so explicitly bound the final chunk.
  const source=f.createReadStream({start,end:end||1})
  let left=end-start+1
  const stream=new Transform({
   transform:(chunk,encoding,cb)=>{
    this.#lastUse=Date.now()
    const slice=chunk.subarray(0,left)
    left-=slice.length
    cb(null,slice)
   },
   flush:cb=>cb(left?Error('Incomplete torrent range'):null)
  })
  this.#consumer=stream
  source.once('error',err=>stream.destroy(err))
  source.pipe(stream)
  stream.once('close',()=>{
   source.destroy()
   if(this.#consumer===stream)this.#consumer=null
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
   if(this.#client&&!this.#client.destroyed)
    await new Promise(resolve=>this.#client.destroy(resolve))
   if(this.#dir)await removeParts(this.#dir)
  }catch(e){cleanupError=e}
  this.#client=this.#torrent=this.#file=null
  this.state=reason||cleanupError?'failed':'stopped'
  this.#options.release()
  this.#done.resolve({reason,cleanupError})
 }
}
