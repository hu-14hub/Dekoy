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
export function bufferTarget({size,duration,speed,remaining,seek}){
 const rate=duration>0?size/duration:512*KiB
 const seconds=speed>=rate*1.5?1:speed>=rate?2:4
 const cap=seek?256*KiB:4*1024*KiB
 return Math.min(remaining,Math.ceil(size/8),cap,Math.max(64*KiB,Math.ceil(rate*seconds*(seek?0.25:1))))
}

export async function openStream(choice,{signal,durationSeconds,bufferSeconds=0,startupMs=bufferSeconds?90000:20000,onBuffer}={}){
 const {session,file}=choice
 const size=file.length,type=types[extname(file.name).toLowerCase()]
 const path='/stream/'+randomBytes(32).toString('hex')
 const server=createServer({maxHeaderSize:8192})
 const cancel=new AbortController()
 let host,active,closing,position=0,target=0,requests=0,duration=durationSeconds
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
  return {...current,offset:position,target,requests}
 }
 function goal(start,remaining,seek){
  return bufferTarget({size,duration,speed:session.stats(start).bytesPerSecond,remaining,seek})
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
  const source=session.read(start,end)
  res.flushHeaders()
  // pipeline propagates both socket backpressure and cancellation to WebTorrent.
  await pipeline(source,async function* gate(chunks){
   let pending=[],held=0,last=performance.now()
   for await(const chunk of chunks){
    if(res!==active)return
    const now=performance.now()
    if(!held&&now-last>750)target=goal(position,end-position+1,true)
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
  const initial=bufferSeconds?Math.min(size,Math.ceil(bufferSeconds*(duration>0?size/duration:512*KiB))):goal(0,size,false)
  session.prioritize(0,initial)
  for(;;){
   startup.throwIfAborted()
   const stats=session.stats()
   onBuffer?.(stats,initial)
   if(stats.buffered>=initial)break
   await wait(75,undefined,{signal:startup})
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
   heartbeat(seconds){
    if(Number.isFinite(seconds)&&seconds>0)duration=seconds
    session.touch()
   }}
 }catch(error){
  await close()
  throw error
 }
}
