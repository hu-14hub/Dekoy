// Portable fields only. Shared by the renderer, SQLite and the optional account adapter.
const ProfileFormat=(()=>{
 const schema=typeof module!=='undefined'?require('./settings-schema.js'):SettingsSchema
 const maxBytes=8*1024*1024
 function need(ok){if(!ok)throw new Error('Invalid library record')}
 const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647
 const object=v=>v&&typeof v==='object'&&!Array.isArray(v)
 function image(v){
  need(positive(v)||typeof v==='string'&&v.length<=5*1024*1024&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(v))
  return v
 }
 function art(value){
  try{
   const u=new URL(value)
   if(u.origin==='https://s4.anilist.co'&&!u.username&&!u.password&&!u.search&&!u.hash)return u.href
  }catch{}
  return ''
 }
 function clean(data){
  need([1,2].includes(data?.version)&&[data.list,data.recent,data.progress,data.cards].every(Array.isArray))
  need([...data.list,...data.recent].every(positive))
  const out={version:2,list:[...new Set(data.list)],recent:[...new Set(data.recent)],autoplay:data.autoplay!==false,cards:[],progress:[]}
  const seen=new Set()
  for(const c of data.cards){
   need(positive(c.id)&&!seen.has(c.id)&&typeof c.name==='string'&&Array.isArray(c.genres))
   seen.add(c.id)
   out.cards.push({id:c.id,name:c.name.slice(0,500),format:typeof c.format==='string'?c.format.slice(0,16):'TV',
    genres:c.genres.filter(g=>typeof g==='string'&&g.length<=40).slice(0,40),
    cover:art(c.cover),banner:art(c.banner),poster:art(c.poster),
    ...(positive(c.episodes)?{episodes:c.episodes}:{}),...(['RELEASING','FINISHED'].includes(c.status)?{status:c.status}:{})})
  }
  seen.clear()
  for(const r of data.progress){
   need(positive(r.id)&&!seen.has(r.id)&&object(r.episodes));seen.add(r.id)
   const row={id:r.id,arc:r.arc===true,episodes:{}}
   for(const [n,item] of Object.entries(r.episodes)){
    need(/^\d{1,6}$/.test(n)&&object(item)&&[item.duration,item.position].every(Number.isFinite)&&item.position>=0&&item.position<=item.duration)
    row.episodes[n]={position:item.position,duration:item.duration,done:item.done===true}
   }
   for(const field of ['latest','newEpisode','waiting']){
    if(r[field]!=null){need(Number.isSafeInteger(r[field])&&r[field]>=0&&r[field]<=999999);row[field]=r[field]}
   }
   for(const field of ['checkAfter','updated']){
    if(r[field]!=null){need(Number.isSafeInteger(r[field])&&r[field]>=0&&r[field]<=8640000000000000);row[field]=r[field]}
   }
   out.progress.push(row)
  }
  if(data.version===2){
   if(data.historyGeneration!=null){
    need(positive(data.historyGeneration))
    out.historyGeneration=data.historyGeneration
   }
   if(data.profile!=null){
    const v=data.profile;need(object(v))
    const profile=out.profile={}
    if(v.name!=null){need(typeof v.name==='string'&&v.name.length<=24);profile.name=v.name}
    if(v.goal!=null){need(Number.isInteger(v.goal)&&v.goal>=1&&v.goal<=168);profile.goal=v.goal}
    if(v.bannerY!=null){need(Number.isFinite(v.bannerY)&&v.bannerY>=0&&v.bannerY<=100);profile.bannerY=v.bannerY}
    for(const key of ['avatar','banner'])if(v[key]!=null)profile[key]=image(v[key])
   }
   if(data.activity!=null){
    need(object(data.activity));out.activity={}
    for(const [day,value] of Object.entries(data.activity)){
     need(/^\d{4}-(?:[1-9]|1[012])-(?:[1-9]|[12]\d|3[01])$/.test(day)&&Number.isFinite(value)&&value>=0)
     out.activity[day]=value
    }
   }
   if(data.playback!=null){
    need(['auto','torrent'].includes(data.playback.source))
    out.playback={source:data.playback.source}
   }
   if(data.settings!=null){
    need(object(data.settings))
    const settings=schema.clean(data.settings)
    if(Object.keys(settings).length)out.settings=settings
   }
   if(data.providers!=null){
    need(Array.isArray(data.providers)&&data.providers.length>0&&data.providers.every(p=>['tsukihime','animetosho','nyaa','nekobt','anirena'].includes(p)))
    out.providers=[...new Set(data.providers)]
    if(data.providerVersion===2)out.providerVersion=2
   }
  }
  need(new TextEncoder().encode(JSON.stringify(out)).length<=maxBytes)
  return out
 }
 return {clean,maxBytes}
})()
if(typeof module!=='undefined')module.exports=ProfileFormat
