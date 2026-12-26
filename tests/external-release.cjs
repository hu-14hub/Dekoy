// Opt-in public test only. Restrict live discovery to releases listed without Arabic.
// Load the same modules as the running service, including installed builds.
const appRequire=require('node:module').createRequire(require('node:path').resolve('serve.cjs'))
const player=appRequire('./player-process.cjs')
const {createPlayer}=player
const live=appRequire('./streaming/multi-provider.cjs').createMultiProvider()
player.createPlayer=(launch,resolve)=>createPlayer(launch,resolve,{
 async discover(...args){
  const result=await live.discover(...args)
  const releases=result.releases.filter(r=>(process.env.DEKOY_SYNC_TEST!=='1'||/SubsPlease/i.test(r.name))&&r.subtitles?.length&&!r.subtitles.some(v=>/^ar/i.test(v)))
  return {...result,releases}
 }
})

// Only the test profile shifts a real SRT to reproduce a known timing fault.
if(process.env.DEKOY_SYNC_TEST==='1'){
 const api=appRequire('./streaming/arabic-subtitles.cjs')
 const discover=api.createArabicDiscovery()
 const session=api.subtitleSession
 api.subtitleSession=(value,release,send)=>session(value,release,send,async(...args)=>{
  const text=await discover(...args)
  const drift=process.env.DEKOY_DRIFT_TEST==='1'
  const shifted=text?.replace(/(\d\d):(\d\d):(\d\d),(\d{3})/g,(_,h,m,s,ms)=>
   new Date(Math.round(((+h*3600 + +m*60 + +s)*1000 + +ms)*(drift?1.025:1)+(drift?0:2000))).toISOString().slice(11,23).replace('.',','))
  if(process.env.DEKOY_IMPORT_TEST && shifted){
   require('node:fs').writeFileSync(process.env.DEKOY_IMPORT_TEST,shifted,{flag:'wx'})
   return text
  }
  return shifted
 })
}

if(process.env.DEKOY_SCORE_REPORT){
 const api=appRequire('./streaming/arabic-subtitles.cjs')
 const search=api.createArabicSearch()
 const session=api.subtitleSession
 api.subtitleSession=(value,release,send)=>session(value,release,send,async(...args)=>{
  const tracks=await search(...args)
  const scores=tracks.map(({provider,providers,match,quality,score})=>({provider,providers,match,quality,score}))
  require('node:fs').writeFileSync(process.env.DEKOY_SCORE_REPORT,JSON.stringify(scores),{flag:'wx'})
  // Simulate two edits only in the temporary test profile, after real selection.
  if(process.env.DEKOY_SEGMENT_TEST==='1'&&tracks[0]){
   const track=tracks[0]
   const text=track.text.replace(/(\d\d):(\d\d):(\d\d),(\d{3})/g,(_,h,m,s,ms)=>{
    const t=(+h*3600 + +m*60 + +s)*1000 + +ms
    return new Date(Math.max(0,t-(t>=200000?8400:1200))).toISOString().slice(11,23).replace('.',',')
   })
   return {...track,text}
  }
  return tracks[0]
 })
}
