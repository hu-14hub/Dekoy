const {ProviderError}=require('./json-client.cjs')
const {normalize}=require('./media-identity.cjs')
const {convert,releaseTags}=require('./subtitle-text.cjs')
const {matches}=require('./subtitle-archive.cjs')

const origin='https://sub.wyzie.io'
function query({imdb,movie,season,episode}){
 if(!/^tt\d{7,12}$/.test(imdb))return
 const params=new URLSearchParams({id:imdb,language:'ar',format:'srt,vtt,ass,ssa',machine:'exclude',limit:100})
 if(!movie){
  if(![season,episode].every(n=>Number.isSafeInteger(n)&&n>0))return
  params.set('season',season)
  params.set('episode',episode)
 }
 return params.toString()
}
function downloadPath(raw){
 if(typeof raw!=='string'||raw.length>8192)return
 let url
 try{url=new URL(raw)}catch{return}
 if(url.origin!==origin||url.username||url.password||url.hash||!url.pathname.startsWith('/c/'))return
 const params=url.searchParams
 if(!params.get('tok')||params.has('key')||params.has('dual')||params.has('offset')||params.has('shift')||params.has('fps'))return
 if(params.has('lang')&&!/^ar(?:-[a-z]{2})?$/i.test(params.get('lang')))return
 // Preserve the signed query bytes. Request text conversion, never translation.
 if(params.has('to'))return
 return url.pathname+url.search+'&to=srt'
}
function rank(rows,identity,release={}){
 const group=normalize(typeof release==='string'?release:release.group)
 const video=releaseTags(release.name||'')
 const found=[]
 for(const row of rows){
  if(!/^ar(?:-[a-z]{2})?$/i.test(row?.language)||!/^(srt|vtt|ass|ssa)$/i.test(row.format)||row.machine||row.ai)continue
  if(row.imdbId!=null&&row.imdbId!==identity.imdb)continue
  if(['season','episode'].some(k=>row[k]!=null&&Number(row[k])!==(identity[k]??0)))continue
  if(row.match?.reasons?.some?.(r=>['wrong_episode','wrong_season'].includes(r))||row.quality?.flags?.includes?.('wrong_language'))continue
  const path=downloadPath(row.url)
  if(!path)continue
  const labels=[row.fileName,row.release,row.matchedRelease].filter(s=>typeof s==='string'&&s).map(s=>s.slice(0,512))
  if(labels.some(s=>!matches(s,identity,false)))continue
  const exact=!identity.movie&&labels.some(s=>matches(s,identity,true))
  const tags=releaseTags(labels.join(' ')+' '+(row.origin||''))
  let score=exact?20:0
  if(group&&labels.some(s=>normalize(s).includes(group)))score+=35
  if(video.crc&&tags.crc===video.crc)score+=100
  if(video.source&&tags.source)score+=video.source===tags.source?15:-15
  if(tags.resolution===(release.resolution||video.resolution))score+=6
  if(tags.codec&&tags.codec===video.codec)score+=3
  found.push({id:path.split('?')[0],path,score,hint:{labels,source:row.origin}})
 }
 return found.sort((a,b)=>b.score-a.score)
}
const wyzie={
 id:'wyzie',
 create({client,apiKey}){
  let active
  const downloads=new WeakMap()
  function clients(key){
   // Wyzie requires query authentication. Keep it outside the shared cache path.
   const common={name:'Wyzie',spacing:600}
   const index=client({...common,base:origin+'/search?key='+encodeURIComponent(key)+'&',
    format:'JSON',parse:JSON.parse,accept:'application/json'})
   const files=client({...common,base:origin,format:'subtitle',accept:'*/*',parse:convert})
   return {key,index,files}
  }
  return {
   async search({identity,resolveIdentity,release},signal){
    const key=await apiKey()
    signal.throwIfAborted()
    if(!key){active=undefined;return []}
    identity??=await resolveIdentity?.(signal)
    const path=identity&&query(identity)
    if(!path)return []
    if(active?.key!==key)active=clients(key)
    const {index,files}=active
    let rows
    try{
     rows=await index.get(path,data=>{
      if(!Array.isArray(data))throw new ProviderError('Invalid Wyzie response')
      return data
     },signal)
    }catch(e){
     if(e.status===404)return []
     throw e
    }
    return rank(rows,identity,release).map(({id,path,hint})=>{
     const candidate={id,hint,language:'ar',format:'srt'}
     downloads.set(candidate,{files,path})
     return candidate
    })
   },
   async download(candidate,signal){
    const item=downloads.get(candidate)
    if(!item||item.files!==active?.files)return
    return item.files.get(item.path,text=>text,signal)
   }
  }
 }
}
module.exports={wyzie,query,rank}
