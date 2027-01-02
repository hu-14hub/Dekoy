import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {createMultiProvider} from '../streaming/multi-provider.cjs'
import {createHistory} from '../streaming/stream-history.cjs'
import {deliveryRisk,bufferTarget} from '../streaming/stream-server.mjs'
import {rankCandidates,selectRelease} from '../streaming/release-selector.mjs'
import {weights} from '../streaming/release-score.mjs'
import {mediaDuration} from '../streaming/subtitle-tracks.mjs'

const value={aniId:42,episode:1}
const release=id=>({id,name:'Bench S01E01 1080p',infoHash:String(id).repeat(40),provider:'nyaa',providerIds:{nyaa:id}})
test('mapped release starts before a stalled provider, cancellation stops outstanding requests',async()=>{
 let canceled=false
 const service=createMultiProvider({
  nyaa:{discover:async()=>({numbering:{season:1},releases:[release(1)]})},
  nekobt:{discover:async(_,{signal})=>{
   try{await delay(5000,undefined,{signal})}finally{canceled=signal.aborted}
  }}
 })
 const result=await service.progressive(value,{signal:AbortSignal.timeout(1000)})
 assert.equal(result.total,1)
 assert.equal(result.numbering.season,1)
 result.cancel()
 await delay(5)
 assert(canceled)
})
test('history adjusts ties, cools failed hashes and expires without changing quality preference',()=>{
 let now=0
 const history=createHistory(()=>now)
 const a=release(1),b=release(2)
 assert.equal(Object.values(weights).reduce((n,v)=>n+v,0),100)
 history.success(b,2)
 assert.equal(rankCandidates([a,b],{history})[0].release,b)
 const restarted=createHistory(()=>now)
 restarted.restore(JSON.parse(JSON.stringify(history.snapshot())))
 assert.equal(restarted.evidence(b).score,history.evidence(b).score)
 history.failed(b)
 assert.equal(rankCandidates([a,b],{history})[0].release,a)
 assert.equal(rankCandidates([b],{history}).length,1)
 now+=61000
 assert(!history.evidence(b).cooling)
 now+=86400000
 assert.equal(history.evidence(b).score,.5)
})
test('unstable delivery increases automatic cushion without inflating small seeks',()=>{
 const speed=100000
 const args={size:speed*1000,duration:1000,speed,remaining:speed*1000}
 const risk=deliveryRisk([0,200000,0,200000,0],speed)
 assert.equal(deliveryRisk([speed,speed,speed,speed,speed],speed),0)
 assert(bufferTarget({...args,risk})>bufferTarget(args))
 assert.equal(bufferTarget({...args,seek:true,risk}),bufferTarget({...args,seek:true}))
})
test('rolling queue fills an open slot before a slow probe finishes and ignores late duplicates',async()=>{
 const seen=[]
 const gate=Promise.withResolvers()
 const engine={maxSessions:2,open(r){
  seen.push(r.id)
  if(r.id===3)gate.resolve([])
  if(r.id!==1)throw Error('Offline')
  return {ready:gate.promise,stop:()=>gate.resolve([])}
 }}
 let end=false
 const next=async()=>{
  if(end)return
  end=true
  await delay(5)
  return {releases:[release(2),release(3)]}
 }
 const start=performance.now()
 await assert.rejects(selectRelease(engine,{anime:{},episode:1,releases:[release(1),release(2)],next},
  {probeMs:1000,sampleMs:100}),/No suitable/)
 assert.deepEqual(seen,[1,2,3])
 assert(performance.now()-start<800)
})
test('four idle sessions make room for a fifth source before the isolated timeout',async()=>{
 const start=performance.now()
 let count=0,peak=0,fifth
 const engine={maxSessions:4,open(r){
  if(r.id===5){
   fifth=performance.now()-start
   throw Error('Offline')
  }
  peak=Math.max(peak,++count)
  const ready=Promise.withResolvers()
  let stopped=false
  return {ready:ready.promise,stats:()=>({peers:0,downloaded:0}),stop(reason){
   if(stopped)return
   stopped=true
   count--
   ready.reject(reason)
  }}
 }}
 await assert.rejects(selectRelease(engine,{anime:{},episode:1,releases:[1,2,3,4,5].map(release)}),/No suitable/)
 assert.equal(peak,4)
 assert.equal(count,0)
 assert(fifth>=3800&&fifth<5500)
})
test('cut check reads verified MP4 and Matroska durations and rejects incomplete headers',()=>{
 const box=(tag,data)=>{
  const head=Buffer.alloc(8)
  head.writeUInt32BE(8+data.length)
  head.write(tag,4)
  return Buffer.concat([head,data])
 }
 const h=Buffer.alloc(20)
 h.writeUInt32BE(1000,12)
 h.writeUInt32BE(150000,16)
 const video=box('moov',box('mvhd',h))
 assert.equal(mediaDuration(video),150)
 assert.equal(mediaDuration(video.subarray(0,20)),undefined)
 const mkv=Buffer.from('1a45dfa380185380678c1549a9668744898400000000','hex')
 mkv.writeFloatBE(150000,mkv.length-4)
 assert.equal(mediaDuration(mkv),150)
})
