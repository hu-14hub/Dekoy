// Service-local, bounded observations. Never store media titles or send telemetry.
function createHistory(now=Date.now){
 const records=new Map()
 const hour=3600000
 function get(key){
  const row=records.get(key)
  if(!row)return
  const age=Math.max(0,now()-row.time)
  if(age>=24*hour){records.delete(key);return}
  return {...row,value:row.value*2**(-age/(4*hour))}
 }
 function add(key,value,delay=0){
  const old=get(key)
  records.delete(key)
  records.set(key,{time:now(),value:old?old.value*.55+value*.45:value,until:now()+delay})
  if(records.size>512)records.delete(records.keys().next().value)
 }
 const group=r=>r.group&&'group:'+r.group.toLowerCase().slice(0,64)
 function evidence(r){
  const sources=Object.keys(r.providerIds??{})
  const source=sources.reduce((sum,id)=>sum+(get('source:'+id)?.value??0),0)/Math.max(1,sources.length)
  const swarm=get(r.infoHash)
  const score=.5+.3*(swarm?.value??0)+.1*(get(group(r))?.value??0)+.1*source
  return {score,cooling:swarm?.until>now()}
 }
 // Persist only recent outcomes alongside a winning cache entry. Older cache
 // snapshots cannot overwrite a newer measurement or extend its lifetime.
 function restore(rows){
  if(!Array.isArray(rows))return
  for(const pair of rows.slice(0,16)){
   if(!Array.isArray(pair))continue
   const [key,row]=pair
   if(typeof key!=='string'||key.length>80||!Number.isFinite(row?.value)||Math.abs(row.value)>1||
      !Number.isSafeInteger(row.time)||row.time>now()||now()-row.time>=24*hour||
      !Number.isSafeInteger(row.until)||row.until>row.time+60000||row.time<=(records.get(key)?.time??-1))continue
   records.set(key,row)
   if(records.size>512)records.delete(records.keys().next().value)
  }
 }
 return {evidence,restore,snapshot:()=>[...records].slice(-16),
  provider(id,ms,matched){add('source:'+id,matched===null?-1:matched?1-Math.min(1,ms/6000):-.15)},
  failed(r){add(r.infoHash,-1,60000)},
  success(r,headroom){
   const quality=Math.min(1,Math.max(0,headroom/1.5))
   add(r.infoHash,quality)
   if(group(r))add(group(r),quality)
  }
 }
}
module.exports={createHistory}
