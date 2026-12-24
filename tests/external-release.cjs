// Opt-in public test only. Restrict live discovery to releases listed without Arabic.
const player=require('../player-process.cjs')
const {createPlayer}=player
const live=require('../streaming/multi-provider.cjs').createMultiProvider()
player.createPlayer=(launch,resolve)=>createPlayer(launch,resolve,{
 async discover(...args){
  const result=await live.discover(...args)
  const releases=result.releases.filter(r=>r.subtitles?.length&&!r.subtitles.some(v=>/^ar/i.test(v)))
  return {...result,releases}
 }
})
