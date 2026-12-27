const assert=require('node:assert/strict')
const {resolveEpisode}=require('../reanime.cjs')
const key={aniId:195604,title:'Black Clover Season 2',episode:1}
const slug='black-clover-season-2-pj578y'
const anime='/anime/'+slug
const watch='/watch/'+slug+'?ep=1'
const canonical=path=>'<link rel="canonical" href="https://reanime.cz'+path+'">'
const detail=canonical(anime)+'<a href="https://anilist.co/anime/195604">AniList</a><a href="/watch/'+slug+'">Watch</a>'
const episode=canonical(watch)+'<title>Black Clover Season 2 - Episode 1 | Re:ANIME</title>'
const search='<a href="'+anime+'">Black Clover Season 2</a>'
async function run(){
 const pages={'/search?q=Black%20Clover%20Season%202':search,[anime]:detail,[watch]:episode}
 const check=(changes={},value=key)=>resolveEpisode(value,undefined,path=>{
  assert(Object.hasOwn(pages,path),path)
  return changes[path]??pages[path]
 })
 assert.equal(await check(),'https://reanime.cz'+watch)
 assert.equal(await check({[anime]:detail.replace('195604','97940')}),null)
 assert.equal(await check({[anime]:detail.replace('anilist.co','example.org')}),null)
 assert.equal(await check({[watch]:episode.replace('ep=1','ep=13')}),null)
 assert.equal(await check({[watch]:episode.replace('Episode 1','Episode 13')}),null)
 assert.equal(await check({[watch]:episode.replace('reanime.cz','reanime.cz.example.org')}),null)
 assert.equal(await check({[watch]:'<html>Unavailable</html>'}),null)
 for(const bad of [{episode:0},{episode:1.5},{aniId:0},{title:''},{url:'https://example.org'}])
  await assert.rejects(check({},{...key,...bad}),/Invalid episode/)
 console.log('Re:ANIME identity, episode, URL and invalid request checks passed')
 if(process.argv.includes('--live')){
  for(const [value,wanted] of [[key,'https://reanime.cz'+watch],[{...key,episode:9999},null]]){
   assert.equal(await resolveEpisode(value,AbortSignal.timeout(12000)),wanted)
   console.log(value.title,value.episode,wanted||'no match')
  }
 }
}
run().catch(error=>{console.error(error);process.exitCode=1})
