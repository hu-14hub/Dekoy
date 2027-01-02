const {createJsonClient,ProviderError}=require('./json-client.cjs')

// Only an explicit parent relationship can redirect an episode lookup.
const query='query($id:Int){Media(id:$id,type:ANIME){id isAdult format episodes title{english romaji native} startDate{year month day} relations{edges{relationType node{id type isAdult}}}}}'
function createIdentityClient(request=fetch){
 const {get}=createJsonClient({base:'https://graphql.anilist.co',name:'AniList',spacing:2200,attempts:1},{
  request:(url,options)=>request('https://graphql.anilist.co',{...options,method:'POST',
   headers:{...options.headers,'Content-Type':'application/json'},
   body:JSON.stringify({query,variables:{id:Number(new URL(url).searchParams.get('id'))}})})
 })
 return (id,signal)=>get('?id='+id,data=>{
  const m=data?.data?.Media
  if(m?.id!==id||m.isAdult!==false)throw new ProviderError('No verified media identity.',404)
  const parents=m.relations.edges.filter(e=>e.relationType==='PARENT'&&e.node.type==='ANIME'&&!e.node.isAdult)
  const {year,month,day}=m.startDate
  const date=year&&month&&day?[year,('0'+month).slice(-2),('0'+day).slice(-2)].join('-'):null
  return {titles:Object.values(m.title).filter(Boolean),date,format:m.format,count:m.episodes,
   parent:parents.length===1?parents[0].node.id:null}
 },signal)
}
function normalize(s){
 return String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
}
function containsTitle(name,titles){
 const text=normalize(name)
 return titles.some(t=>normalize(t).length>=5&&text.includes(normalize(t)))
}
// A first-season release numbered from 1 has no earlier season to count.
// Some indexes include preceding specials in the absolute number. Using it
// as a filename alias would select another regular episode in the same pack.
function releaseAbsolute(episode,season,seasonEpisode,absoluteEpisode){
 if(season===1&&seasonEpisode===episode&&absoluteEpisode!==episode)return null
 return absoluteEpisode
}
module.exports={createIdentityClient,normalize,containsTitle,releaseAbsolute}
