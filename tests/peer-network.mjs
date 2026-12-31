import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {createServer} from 'node:net'
import {setTimeout as wait} from 'node:timers/promises'
import WebTorrent from '../streaming/node_modules/webtorrent/index.js'
import Tracker from '../streaming/node_modules/bittorrent-tracker/server.js'
import Memory from '../streaming/node_modules/memory-chunk-store/index.js'
import {createNetwork} from '../streaming/peer-network.mjs'

const local={torrentPort:{host:'127.0.0.1',port:0},tracker:false,dht:false,
 lsd:false,utp:false,natUpnp:false,natPmp:false,webSeeds:false}
test('local tracker and PEX work during DHT lookup; only empty clients stay warm',{timeout:10000},async t=>{
 const net=createNetwork({idleMs:100})
 const tracker=new Tracker({udp:false,ws:false,stats:false})
 const seed=new WebTorrent(local)
 const client=new WebTorrent({...local,tracker:true,dht:{bootstrap:false,nodes:[]},
  dhtPort:{host:'127.0.0.1',port:0}})
 t.after(async()=>{
  net.close()
  for(const c of [client,seed])if(!c.destroyed)await new Promise(done=>c.destroy(done))
  tracker.close()
 })
 tracker.listen(0,'127.0.0.1')
 await once(tracker,'listening')
 const data=Buffer.alloc(131072,42)
 data.name='test.mp4'
 const src=seed.seed(data,{announce:[],private:false})
 await once(src,'seed')
 const announce=['http://127.0.0.1:'+tracker.http.address().port+'/announce']
 const started=once(tracker,'start')
 const real=client.dht.announce.bind(client.dht)
 let resume
 client.dht.announce=(...args)=>{resume=()=>real(...args)}
 const torrent=client.add(src.infoHash,{announce,store:Memory,deselect:true})
 assert(net.manage(torrent,false))
 const ready=once(torrent,'ready')
 await started
 assert.equal(typeof resume,'function')
 torrent.addPeer('127.0.0.1:'+seed.address().port)
 await ready
 assert(torrent.wires[0].ut_pex)
 assert(torrent.discovery._dhtAnnouncing)
 const announced=once(torrent,'dhtAnnounce')
 client.dht.announce=real
 resume()
 await announced
 const wire=torrent.wires[0]
 await net.release(client,torrent)
 assert(wire.destroyed)
 assert.equal(client.torrents.length,0)
 assert.equal(client.dht.listenerCount('peer'),0)
 assert.equal(net.acquire(-1),client)
 const next=client.add(src.torrentFile,{store:Memory,deselect:true})
 await Promise.all([once(next,'ready'),once(next,'dhtAnnounce')])
 await net.release(client,next)
 await wait(150)
 assert(client.destroyed)
})

test('private and unfinished DHT sessions are never parked',async()=>{
 const net=createNetwork()
 for(const privateFlag of [true,false]){
  const client={dht:{},destroy(done){this.destroyed=true;done()}}
  await net.release(client,{ready:true,private:privateFlag,discovery:{_dhtAnnouncing:!privateFlag}})
  assert(client.destroyed)
  assert.equal(net.acquire(-1),undefined)
 }
 net.close()
})

const stock=process.env.DEKOY_STOCK_HANDSHAKE==='1'
test('silent TCP handshake yields its slot to a queued peer',{timeout:stock?34000:10000},async t=>{
 const net=createNetwork({budget:2})
 const seed=new WebTorrent(local),client=new WebTorrent(local)
 const stall=createServer(socket=>socket.resume())
 const next=createServer(socket=>socket.resume())
 t.after(async()=>{
  net.close()
  for(const c of [client,seed])if(!c.destroyed)await new Promise(done=>c.destroy(done))
  stall.close()
  next.close()
 })
 for(const s of [stall,next]){
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
 }
 const data=Buffer.alloc(65536,7)
 data.name='slow.mp4'
 const src=seed.seed(data,{private:true,announce:[]})
 await once(src,'seed')
 const torrent=client.add(src.infoHash,{private:true,store:Memory,deselect:true})
 if(stock)client.maxConns=2
 else net.manage(torrent,false)
 await once(torrent,'infoHash')
 const ready=once(torrent,'ready')
 torrent.addPeer('127.0.0.1:'+seed.address().port)
 await ready
 assert(!torrent.wires[0].ut_pex)
 const accepted=once(stall,'connection')
 torrent.addPeer('127.0.0.1:'+stall.address().port)
 const [socket]=await accepted
 const start=performance.now()
 const freed=once(socket,'close'),connected=once(next,'connection')
 torrent.addPeer('127.0.0.1:'+next.address().port)
 assert.equal(torrent._queue.length,1)
 await Promise.all([freed,connected])
 const elapsed=performance.now()-start
 t.diagnostic('Queued endpoint admitted after '+Math.round(elapsed)+' ms')
 assert(stock?elapsed>=24000&&elapsed<32000:elapsed>=2800&&elapsed<6000)
})

test('shared outgoing budget, preload hold, retry penalty and useful peer preference',()=>{
 const net=createNetwork({budget:16})
 const order=[]
 function mock(preload){
  const torrent=Object.assign(new EventEmitter(),{client:{},_numPending:0,_numConns:0,
   _queue:Array.from({length:30},(_,id)=>Object.assign(new EventEmitter(),{id,retries:0})),
   wires:[],bitfield:{get:i=>i===2},_selections:{get:()=>({from:2,to:6})},
   _updateWireWrapper(){order.push('normal')},_updateWire(w){order.push(w.id)},
   _drain(){this.last=this._queue.shift();this.last.conn=new EventEmitter();this._numPending++}})
  const control=net.manage(torrent,preload)
  torrent.fill=()=>{for(let i=0;i<30;i++)torrent._drain()}
  return {torrent,control}
 }
 const a=mock(false),b=mock(true)
 b.control.hold(true)
 b.torrent.fill()
 assert.equal(b.torrent._numPending,0)
 const c=mock(true)
 c.torrent.fill()
 assert.equal(c.torrent._numPending,6)
 a.torrent.fill()
 assert.equal(a.torrent._numPending,10)
 const failed=a.torrent.last
 failed.conn.emit('close')
 a.torrent._numPending--
 a.torrent._queue.unshift(failed)
 a.torrent._drain()
 assert.notEqual(a.torrent.last.id,failed.id)
 a.torrent.wires=[1,2,3].map(id=>({id,downloadSpeed:()=>id,peerPieces:{get:i=>id!==3&&i===3}}))
 a.control.focus(2,4)
 a.torrent._updateWireWrapper()
 a.torrent._updateWireWrapper()
 assert.deepEqual(order,[2,'normal','normal'])
 for(const s of [a,b,c])s.torrent.emit('close')
 net.close()
})
