// Keep legacy list keys 0–9 stable. Other keys are deterministic across sessions.
const MediaModel={
 key(aniId){
  const seed=banners.indexOf(aniId)
  return seed<0?banners.length+aniId:seed
 },
 valid(m){return m?.type==='ANIME'&&!m.isAdult&&Number.isSafeInteger(m.id)&&m.id>0},
 season(date=new Date()){
  return {year:date.getFullYear(),season:['WINTER','SPRING','SUMMER','FALL'][Math.floor(date.getMonth()/3)]}
 },
 kinds:['TV','TV_SHORT','MOVIE','OVA','ONA','SPECIAL','MUSIC'],
 statuses:['FINISHED','RELEASING','NOT_YET_RELEASED','CANCELLED','HIATUS'],
 genres:['Action','Adventure','Comedy','Drama','Ecchi','Fantasy','Horror','Mahou Shoujo','Mecha','Music','Mystery','Psychological','Romance','Sci-Fi','Slice of Life','Sports','Supernatural','Thriller'],
 sorts:['POPULARITY_DESC','SCORE_DESC','TRENDING_DESC','START_DATE_DESC','TITLE_ROMAJI']
}
