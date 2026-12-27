const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
 const p=await browser.newPage()
 await p.goto(require('url').pathToFileURL(process.cwd()+'/index.html').href+'#my-list')
 const stats=await p.evaluate(async()=>{
  const stats=[]
  const ids=[1,113415,16498,19603,131681,5114,11061,21,205909,154587,101922,151807,191656]
  const query='query($ids:[Int]){Page{media(type:ANIME,id_in:$ids){id type title{english} episodes description nextAiringEpisode{episode} streamingEpisodes{title thumbnail}}}}'
  const response=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,variables:{ids}})})
  if(!response.ok)throw Error('AniList '+response.status)
  const {data}=await response.json()
  for(const aniId of ids){
   const raw=data.Page.media.find(media=>media.id===aniId)
   const item={...mapAnime(raw),streams:raw.streamingEpisodes.map(e=>({name:e.title,still:safeURL(e.thumbnail)})),nextEpisode:raw.nextAiringEpisode?.episode}
   const rows=await EpisodeSource.load(item,false)
   const complete=rows.filter(r=>r.name&&r.still&&r.summary).length
   stats.push({aniId,count:rows.length,complete,first:rows[0]?.name,missing:rows.map((e,k)=>e.still&&e.summary&&e.name?null:k+1).filter(Boolean).slice(0,10)})
  }
  return stats
 })
 console.table(stats)
 for(const stat of stats)assert(stat.complete>0)
 assert.equal(stats[0].first,'Asteroid Blues')
 assert.equal(stats[0].count,26)
 assert.equal(stats[4].count,12)
 assert.match(stats[4].first,/judg/i)
 assert(stats[7].count>1088)
 assert.match(stats.at(-1).first,/Even High School Boys/i)
 await p.evaluate(async()=>{
  const i=registerAnime({id:191656,type:'ANIME',title:{english:'Even the Student Council Has Its Holes!'}})
  await showEpisodes(i)
 })
 const heading=p.locator('.ep-copy [aria-live] h3')
 assert.equal(await p.locator('.episode-list li strong').count(),0)
 const cards=p.locator('.episode-list li button')
 assert((await cards.first().ariaSnapshot()).includes(await heading.textContent()))
 assert.match(await heading.textContent(),/Even High School Boys/i)
 await p.keyboard.press('ArrowRight')
 assert((await cards.nth(1).ariaSnapshot()).includes(await heading.textContent()))
 assert.match(await heading.textContent(),/Savior Tan/i)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
