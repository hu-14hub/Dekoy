const AniQueries=(()=>{
 const card=`fragment Card on Media {
  id type isAdult title { english romaji native }
  coverImage { extraLarge large } startDate { year } bannerImage genres format averageScore status seasonYear season popularity trending
 }`
 const summary=`description(asHtml:false) popularity season episodes duration
 startDate { year month day }`
 const home=`query Home($season:MediaSeason,$year:Int){
  featured:Page(perPage:20){media(type:ANIME,isAdult:false,status_in:[RELEASING,FINISHED],format_in:[TV,TV_SHORT,ONA,MOVIE],sort:TRENDING_DESC){...Card ${summary} trailer { id site }}}
  trending:Page(perPage:10){media(type:ANIME,isAdult:false,sort:TRENDING_DESC){...Card}}
  popular:Page(perPage:10){media(type:ANIME,isAdult:false,sort:POPULARITY_DESC){...Card}}
  rated:Page(perPage:10){media(type:ANIME,isAdult:false,sort:SCORE_DESC){...Card}}
  seasonal:Page(perPage:10){media(type:ANIME,isAdult:false,season:$season,seasonYear:$year,sort:POPULARITY_DESC){...Card}}
  series:Page(perPage:10){media(type:ANIME,isAdult:false,format:TV,status:RELEASING,sort:POPULARITY_DESC){...Card}}
  movies:Page(perPage:10){media(type:ANIME,isAdult:false,format:MOVIE,status:FINISHED,sort:POPULARITY_DESC){...Card}}
  upcoming:Page(perPage:10){media(type:ANIME,isAdult:false,status:NOT_YET_RELEASED,sort:POPULARITY_DESC){...Card}}
 } ${card}`
 const search=`query Browse($page:Int,$search:String,$genre:String,$formats:[MediaFormat],$status:MediaStatus,$season:MediaSeason,$year:Int,$sort:[MediaSort]){
  Page(page:$page,perPage:20){
   pageInfo{hasNextPage}
   media(type:ANIME,isAdult:false,search:$search,genre:$genre,format_in:$formats,status:$status,season:$season,seasonYear:$year,sort:$sort){...Card ${summary}}
  }
 } ${card}`
 const detail=`query Details($id:Int!){
  Media(id:$id,type:ANIME,isAdult:false){
   ...Card ${summary}
   trailer { id site }
   streamingEpisodes {title thumbnail}
   nextAiringEpisode {episode}
   tags {name isMediaSpoiler isGeneralSpoiler isAdult}
   studios {nodes{name}}
   staff(page:1,perPage:25,sort:RELEVANCE){edges{role node{name{full}}}}
   characters(page:1,perPage:8,sort:[ROLE,RELEVANCE]){
    edges{node{name{full native} image{large medium}} voiceActors(language:JAPANESE){name{full}}}
   }
   relations {edges{relationType node{...Card}}}
   recommendations(page:1,perPage:8,sort:RATING_DESC){nodes{mediaRecommendation{...Card}}}
   externalLinks{site url type}
  }
 } ${card}`
 const calendar=`query Calendar($ids:[Int],$start:Int,$end:Int,$page:Int){
  Page(page:$page,perPage:50){
   pageInfo{hasNextPage}
   airingSchedules(mediaId_in:$ids,airingAt_greater:$start,airingAt_lesser:$end,sort:TIME){mediaId episode airingAt}
  }
 }`
 return {home,search,detail,calendar}
})()
