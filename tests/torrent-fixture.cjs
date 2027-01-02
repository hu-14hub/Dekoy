// Preloaded only in the service spawned by tests/progressive.mjs --desktop.
// Replace the provider with generated fixture metadata and disable public discovery.
const {writeFileSync}=require('node:fs')
const player=require('../player-process.cjs')
const {createPlayer,prepareTorrent}=player
const {createMultiProvider}=require('../streaming/multi-provider.cjs')
const {name,infoHash,port,root,marker,backup,cacheDir,numbering}=JSON.parse(process.env.DEKOY_SWARM_FIXTURE)
player.createPlayer=(launch,resolve)=>{
 const available={discover:async value=>({episode:value.episode,anime:{aniId:value.aniId},
  numbering,scanned:1,truncated:false,releases:[{id:1,name,infoHash,batch:!!numbering}]})}
 const offline={discover:async()=>{throw Object.assign(Error('Provider offline'),{status:503})}}
 // The provider missing at startup recovers on the retry after a peer disconnect.
 let first=true
 const recovering={async discover(value){
  if(first){first=false;return offline.discover(value)}
  return {episode:value.episode,anime:{aniId:value.aniId},scanned:1,truncated:false,
   releases:[{id:2,...backup}]}
 }}
 const discovery=createMultiProvider(name.endsWith('.mp4')?
  {tsukihime:available,animetosho:available,nyaa:available,nekobt:recovering}:
  {tsukihime:available,animetosho:recovering,nyaa:available,nekobt:available,...(process.env.DEKOY_EMBEDDED_TEST==='1'?{anirena:available}:{})})
 const prepare=(provider,value,signal,options)=>prepareTorrent(provider,value,signal,{...options,
  engineOptions:{...options.engineOptions,discovery:false,root,downloadLimit:1024*1024},
  selectionOptions:{peersFor:()=>['127.0.0.1:'+port],sampleMs:350}
 })
 writeFileSync(marker,String(process.pid))
 const playbackCache=cacheDir?require('../streaming/playback-cache.mjs').createPlaybackCache(cacheDir):undefined
 return createPlayer(launch,resolve,discovery,prepare,{playbackCache})
}
