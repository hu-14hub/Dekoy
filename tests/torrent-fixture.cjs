// Preloaded only in the service spawned by tests/progressive.mjs --desktop.
// Replace the provider with generated fixture metadata and disable public discovery.
const {writeFileSync}=require('node:fs')
const player=require('../player-process.cjs')
const {createPlayer,prepareTorrent}=player
const {createMultiProvider}=require('../streaming/multi-provider.cjs')
const {name,infoHash,port,root,marker}=JSON.parse(process.env.DEKOY_SWARM_FIXTURE)
player.createPlayer=(launch,resolve)=>{
 const available={discover:async value=>({episode:value.episode,anime:{aniId:value.aniId},
  scanned:1,truncated:false,releases:[{id:1,name,infoHash}]})}
 const offline={discover:async()=>{throw Object.assign(Error('Provider offline'),{status:503})}}
 const discovery=createMultiProvider(name.endsWith('.mp4')?
  {tsukihime:offline,animetosho:available}:{tsukihime:available,animetosho:offline})
 const prepare=(provider,value,signal,options)=>prepareTorrent(provider,value,signal,{...options,
  engineOptions:{discovery:false,root,downloadLimit:1024*1024},
  selectionOptions:{peersFor:()=>['127.0.0.1:'+port],sampleMs:350}
 })
 writeFileSync(marker,String(process.pid))
 return createPlayer(launch,resolve,discovery,prepare)
}
