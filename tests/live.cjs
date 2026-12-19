const fs=require('node:fs'),assert=require('node:assert/strict')
const Client=Function(['queries','cache','errors','client'].map(n=>fs.readFileSync('anilist/'+n+'.js','utf8')).join('\n')+'\nreturn AniClient')()
;(async()=>{
 const client=new Client()
 const date=new Date()
 const home=(await client.request('home',{ids:[21,113415,16498,19603,101922,154587,151807,21519,199,20954],season:['WINTER','SPRING','SUMMER','FALL'][Math.floor(date.getMonth()/3)],year:date.getFullYear()})).data
 for(const [name,group] of Object.entries(home)){console.log(name,group.media.length);assert(group.media.length)}
 const page=(await client.request('search',{search:'Frieren',page:1,sort:['SEARCH_MATCH'],formats:['TV'],genre:'Fantasy'})).data.Page
 assert(page.media.some(m=>m.id===154587))
 const one=(await client.request('detail',{id:21})).data.Media
 assert(one.characters.nodes.length&&one.relations.edges.length&&one.recommendations.nodes.length)
 console.log('Search and details passed',one.title.english)
})().catch(e=>{console.error(e);process.exitCode=1})
