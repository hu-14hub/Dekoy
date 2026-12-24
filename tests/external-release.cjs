// Opt-in public test only. Restrict live discovery to releases listed without Arabic.
const player=require('../player-process.cjs')
const {createPlayer}=player
const live=require('../streaming/multi-provider.cjs').createMultiProvider()
player.createPlayer=(launch,resolve)=>createPlayer(launch,resolve,{
 async discover(...args){
  const result=await live.discover(...args)
  const releases=result.releases.filter(r=>(process.env.DEKOY_SYNC_TEST!=='1'||/SubsPlease/i.test(r.name))&&r.subtitles?.length&&!r.subtitles.some(v=>/^ar/i.test(v)))
  return {...result,releases}
 }
})

// Only the test profile shifts a real SRT to reproduce a known timing fault.
if(process.env.DEKOY_SYNC_TEST==='1'){
 const api=require('../streaming/arabic-subtitles.cjs')
 const discover=api.createArabicDiscovery()
 const session=api.subtitleSession
 api.subtitleSession=(value,release,send)=>session(value,release,send,async(...args)=>{
  const text=await discover(...args)
  const drift=process.env.DEKOY_DRIFT_TEST==='1'
  return text?.replace(/(\d\d):(\d\d):(\d\d),(\d{3})/g,(_,h,m,s,ms)=>
   new Date(Math.round(((+h*3600 + +m*60 + +s)*1000 + +ms)*(drift?1.025:1)+(drift?0:2000))).toISOString().slice(11,23).replace('.',','))
 })
}
