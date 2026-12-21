// Preloaded only in the service spawned by tests/progressive.mjs --desktop.
// Replace the provider with generated fixture metadata and disable public discovery.
const {writeFileSync}=require('node:fs')
const player=require('../player-process.cjs')
const {createPlayer,prepareTorrent}=player
const {name,infoHash,port,root,marker}=JSON.parse(process.env.DEKOY_SWARM_FIXTURE)
player.createPlayer=(launch,resolve)=>{
 const discovery={discover:async value=>({episode:value.episode,anime:{},releases:[{id:1,name,infoHash}]})}
 const prepare=(provider,value,signal)=>prepareTorrent(provider,value,signal,{
  engineOptions:{discovery:false,root,downloadLimit:1024*1024},
  selectionOptions:{peersFor:()=>['127.0.0.1:'+port],sampleMs:350}
 })
 writeFileSync(marker,String(process.pid))
 return createPlayer(launch,resolve,discovery,prepare)
}
