import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {pipeline} from 'node:stream/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {extname} from 'node:path'

const types={'.mkv':'video/x-matroska','.webm':'video/webm','.mp4':'video/mp4','.m4v':'video/mp4'}
const KiB=1024

export function byteRange(header,size){
 if(header===undefined)return {start:0,end:size-1}
 const match=/^bytes=(\d*)-(\d*)$/i.exec(header)
 if(!match||(!match[1]&&!match[2]))return null
 const a=Number(match[1]),b=Number(match[2])
 if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))return null
 const start=match[1]?a:Math.max(size-b,0)
 const end=match[1]&&match[2]?Math.min(size-1,b):size-1
 return start<=end?{start,end}:null
}

// Avoid filling the entire file before launch. Allow a larger cushion on a
// slower swarm and a much shorter one for seeks and container index probes.
// Require multiple observations before reacting to bursty piece delivery.
export function deliveryRisk(samples,rate){
 if(samples.length<5||!rate)return 0
 const mean=samples.reduce((a,b)=>a+b,0)/samples.length
 const low=samples.filter(n=>n<rate*.8).length
 if(!low||mean>=rate*2)return 0
 const variance=samples.reduce((a,b)=>a+(b-mean)**2,0)/samples.length
 return Math.min(1,(low/samples.length)*(.5+Math.sqrt(variance)/rate))
}
export function bufferTarget({size,duration,speed,remaining,seek,risk=0}){
 const rate=duration>0?size/duration:512*KiB
 const base=speed>=rate*2?2:speed>=rate*1.35?4:speed>=rate?6:10
 const seconds=seek||!risk?base:Math.max(base,Math.ceil(10+20*risk))
 const cap=seek?256*KiB:16*1024*KiB
 return Math.min(remaining,Math.ceil(size/8),cap,Math.max(64*KiB,Math.ceil(rate*seconds*(seek?0.25:1))))
}

export function lookAheadBytes(rate,speed){
 const seconds=speed>=2*rate?90:speed>=rate?60:30
 return Math.max(256*KiB,Math.min(64*1024*KiB,Math.ceil(rate*seconds)))
}

export async function openStream(choice,{signal,durationSeconds,resumeFraction,bufferSeconds=0,startupMs=bufferSeconds?90000:20000,onBuffer}={}){
 const {session,file}=choice
 const size=file.length,type=types[extname(file.name).toLowerCase()]
 const path='/stream/'+randomBytes(32).toString('hex')
 const server=createServer({maxHeaderSize:8192})
 const cancel=new AbortController()
 let host,active,closing,position=0,target=0,requests=0,duration=durationSeconds
 let speed=choice.live?.postHeaderBps, sampled=0
 const samples=[]
 const risk=()=>bufferSeconds||!duration?0:deliveryRisk(samples,rate())
 const rate=()=>duration>0?size/duration:512*KiB
 const steady=choice.live?.measuredMs>=1000&&choice.live.connectedFraction>=.95&&
  choice.live.coverage===1&&choice.headroom>=1.35
 function sample(snapshot){
  const now=performance.now()
  if(!sampled||now-sampled>=500){
   const {bytesPerSecond:current=0,buffered:ahead}=snapshot??session.stats(position)
   if(ahead<rate()*15){
    samples.push(current)
    if(samples.length>10)samples.shift()
   }else samples.length=0
   speed=speed==null?current:speed*.65+current*.35
   sampled=now
  }
  return speed
 }
 function close(){
  if(closing)return closing
  closing=(async()=>{
   signal?.removeEventListener('abort',close)
   cancel.abort()
   active?.destroy()
   const stopped=session.stop()
   if(server.listening){
    const finished=new Promise(resolve=>server.close(resolve))
    server.closeAllConnections()
    await finished
   }
   return stopped
  })()
  return closing
 }
 function stats(){
  const current=session.stats(position)
  return {...current,offset:position,target,requests,rate:rate(),speed:sample(current),risk:risk()}
 }
 function goal(start,remaining,seek){
  if(resumeFraction&&start===0)return Math.min(remaining,256*KiB)
  const speed=sample()
  const target=bufferTarget({size,duration,speed,remaining,seek,risk:requests?risk():0})
  // Only shorten automatic startup after sustained delivery and a second
  // speed check. Keep fixed, unknown-rate and stalled streams conservative.
  if(start===0&&!bufferSeconds&&!risk()&&duration>0&&steady&&speed>=rate()*1.35)
   return Math.min(target,Math.max(64*KiB,Math.ceil(rate()*3)))
  return target
 }
 async function serve(req,res){
  res.setHeader('Cache-Control','private, no-store')
  if(req.headers.host!==host||req.url!==path||req.headers.origin||req.headers['sec-fetch-site'])
   return res.writeHead(404).end()
  if(req.method!=='HEAD'&&req.method!=='GET')return res.writeHead(405,{Allow:'GET, HEAD'}).end()
  res.setHeader('Accept-Ranges','bytes')
  const range=byteRange(req.headers.range,size)
  if(!range)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
  const {start,end}=range,length=end-start+1
  if(req.headers.range!==undefined){
   res.statusCode=206
   res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
  }
  res.setHeader('Content-Type',type)
  res.setHeader('Content-Length',length)
  if(req.method==='HEAD')return res.end()
  active?.destroy()
  active=res
  position=start
  requests++
  target=goal(start,length,start!==0)
  session.prioritize(start,target)
  const source=session.read(start,end,()=>lookAheadBytes(rate(),risk()>.3?rate():sample()))
  res.flushHeaders()
  // pipeline propagates both socket backpressure and cancellation to WebTorrent.
  await pipeline(source,async function* gate(chunks){
   let pending=[],held=0,last=performance.now()
   for await(const chunk of chunks){
    if(res!==active)return
    const now=performance.now()
    if(!held&&now-last>750){
     // Never hold a short index probe or the first bytes after a seek.
     // On a sustained stall rebuild a cushion before feeding the decoder.
     target=goal(position,end-position+1,position===start||now-last<2000)
     session.prioritize(position,target)
    }
    pending.push(chunk)
    held+=chunk.length
    if(held<target)continue
    target=0
    for(const data of pending){
     if(res!==active)return
     position+=data.length
     yield data
    }
    pending=[]
    held=0
    last=performance.now()
   }
   if(held||position!==end+1)throw Error('Incomplete torrent response')
  },res)
 }
 server.on('request',(req,res)=>{
  serve(req,res).catch(()=>res.destroy()).finally(()=>{
   if(active===res)active=null
  })
 })
 server.maxConnections=6
 server.headersTimeout=5000
 server.keepAliveTimeout=3000
 try{
  if(!type||!Number.isSafeInteger(size)||size<=0)throw Error('Unsupported selected file')
  signal?.throwIfAborted()
  session.done.then(()=>cancel.abort())
  const startup=AbortSignal.any([cancel.signal,AbortSignal.timeout(startupMs),...(signal?[signal]:[])])
  // The selector already started the background file selection.
  const resumeAt=resumeFraction?Math.floor(size*resumeFraction):0
  let initial=bufferSeconds&&!resumeAt?Math.min(size,Math.ceil(bufferSeconds*rate())):goal(0,size,false)
  const resumeTarget=resumeAt&&bufferSeconds?Math.min(size-resumeAt,Math.ceil(bufferSeconds*rate())):0
  if(resumeTarget)session.prioritize(resumeAt,resumeTarget)
  session.prioritize(0,initial)
  for(;;){
   startup.throwIfAborted()
   const stats=session.stats()
   if(!bufferSeconds){
    const revised=goal(0,size,false)
    if(revised>initial)session.prioritize(0,revised)
    initial=revised
   }
   if(stats.buffered>=initial&&resumeTarget){
    const ahead=session.stats(resumeAt)
    onBuffer?.(ahead,resumeTarget)
    if(ahead.buffered>=resumeTarget)break
   }else{
    onBuffer?.(stats,initial)
    if(stats.buffered>=initial)break
   }
   if(session.waitForPiece)await session.waitForPiece(startup)
   else await wait(75,undefined,{signal:startup})
  }
  startup.throwIfAborted()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  server.on('error',close)
  host='127.0.0.1:'+server.address().port
  startup.throwIfAborted()
  session.done.then(close)
  signal?.addEventListener('abort',close,{once:true})
  return {url:'http://'+host+path,close,stats,session,initialTarget:initial,
   heartbeat(seconds,played){
    if(Number.isFinite(seconds)&&seconds>0)duration=seconds
    session.touch(played/duration)
   }}
 }catch(error){
  await close()
  throw error
 }
}
