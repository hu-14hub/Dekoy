// A runtime belongs to one player service. Never retain a torrent, its peer
// queue, or its connections. Keep at most one empty public client for 5 min.
export function createNetwork({idleMs=300000,budget=64}={}){
 let idle,timer,closed=false
 const active=new Set()
 function discard(){
  clearTimeout(timer)
  const old=idle
  idle=null
  if(old&&!old.destroyed)old.destroy()
 }
 function acquire(limit){
  if(!idle||idle.destroyed)return
  const client=idle
  clearTimeout(timer)
  idle=null
  client.off('error',discard)
  client.throttleDownload(limit)
  return client
 }
 async function release(client,torrent){
  const destroy=()=>new Promise(done=>client.destroyed?done():client.destroy(done))
  // torrent-discovery doesn't cancel an in-flight DHT lookup when detached.
  // Only park a client once a completed announce and teardown are confirmed.
  if(closed||idle||client.destroyed||!client.dht||!torrent?.ready||torrent.destroyed||
     torrent.private||torrent.discovery?._dhtAnnouncing!==false)return destroy()
  try{
   await new Promise((resolve,reject)=>client.remove(torrent,err=>err?reject(err):resolve()).catch(reject))
  }catch{return destroy()}
  if(closed||idle||client.destroyed||client.torrents.length)return destroy()
  idle=client
  idle.once('error',discard)
  timer=setTimeout(discard,idleMs)
  timer.unref()
 }
 function manage(torrent,preload){
  // WebTorrent 3.0.21 applies maxConns per torrent. Its public API has no
  // per-dial deadline or retry scheduling. Isolate the version-specific hook
  // here and leave other versions on their own queue implementation.
  if(!Array.isArray(torrent._queue)||typeof torrent._drain!=='function'||
     !Number.isInteger(torrent._numPending)||!Number.isInteger(torrent._numConns))return
  const drain=torrent._drain,update=torrent._updateWireWrapper
  const penalties=new Map()
  const entry={torrent,preload}
  active.add(entry)
  let start=performance.now(),last=start,delay=0,focus,held=false
  const count=t=>t._numConns+t._numPending
  const useful=wire=>!wire.destroyed&&wire.downloadSpeed()>0&&(!focus||
   wire.peerPieces?.get(focus.first)||wire.peerPieces?.get(focus.last))
  // Give the best already-delivering wire one turn on a new urgent range,
  // then retain WebTorrent's normal randomized scheduling and request limits.
  if(typeof update==='function'&&typeof torrent._updateWire==='function'){
   torrent._updateWireWrapper=()=>{
    if(focus?.pending&&!torrent.destroyed&&torrent.wires.length>1){
     const selection=torrent._selections?.get?.(0)
     if(selection&&selection.from<=focus.first&&selection.to>=focus.first){
      focus.pending=false
      let best
      for(const wire of torrent.wires){
       if(wire.peerChoking||!useful(wire)||!wire.peerPieces.get(focus.first))continue
       if(!best||wire.downloadSpeed()>best.downloadSpeed())best=wire
      }
      if(best)torrent._updateWire(best)
     }
    }
    update.call(torrent)
   }
  }
  function tune(){
   const now=performance.now()
   const healthy=torrent.wires.some(useful)
   const stalled=now-last>2500
   const limit=held?0:entry.preload?6:stalled?40:healthy?16:now-start>1000?24:12
   let available=budget
   for(const other of active)if(other!==entry)available-=count(other.torrent)
   torrent.client.maxConns=Math.max(0,Math.min(limit,available))
   return healthy
  }
  function admit(){
   if(torrent.destroyed||torrent.paused||!torrent._queue?.length)return
   const healthy=tune()
   if(count(torrent)>=torrent.client.maxConns)return
   const now=performance.now()
   const queue=torrent._queue
   // Let fresh endpoints pass failed ones. The library still owns retry
   // counts and its 1/5/15-second minimum backoff.
   const index=queue.findIndex(p=>!p.destroyed&&!(penalties.get(p.id)>now))
   if(index<0)return
   if(index)queue.unshift(queue.splice(index,1)[0])
   const peer=queue[0]
   drain.call(torrent)
   const socket=peer.conn
   if(!socket)return
   const failed=()=>{
    if(torrent.destroyed||peer._handshakeDone)return
    if(penalties.size>=256)penalties.delete(penalties.keys().next().value)
    penalties.set(peer.id,performance.now()+(healthy?6000:1500)*Math.min(3,1+peer.retries))
   }
   socket.once('close',failed)
   peer.once('connect',()=>{
    const connected=performance.now()
    const ms=delay?Math.min(12000,Math.max(3000,delay*6)):8000
    const timeout=setTimeout(()=>{
     // Do not cut off a scarce peer merely because it is slow.
     if(!peer.destroyed&&!peer._handshakeDone&&!torrent.destroyed&&
        (torrent._queue?.length||torrent.wires.some(useful)))peer.destroy()
    },ms)
    timeout.unref()
    socket.once('close',()=>clearTimeout(timeout))
    queueMicrotask(()=>peer.wire?.once('handshake',()=>{
     clearTimeout(timeout)
     penalties.delete(peer.id)
     const elapsed=performance.now()-connected
     delay=delay?delay*.75+elapsed*.25:elapsed
    }))
   })
  }
  torrent._drain=admit
  torrent.on('verified',()=>{last=performance.now()})
  const tick=setInterval(()=>{
   if(!torrent.destroyed&&torrent._queue?.length)admit()
  },250)
  tick.unref()
  torrent.once('close',()=>{
   clearInterval(tick)
   active.delete(entry)
   torrent._drain=drain
   if(update)torrent._updateWireWrapper=update
  })
  return {
   focus(first,last){
    while(first<=last&&torrent.bitfield.get(first))first++
    focus=first<=last?{first,last,pending:true}:null
   },
   hold(value){held=value;if(!value){entry.preload=false;admit()}}
  }
 }
 return {acquire,release,manage,close(){closed=true;discard()}}
}
