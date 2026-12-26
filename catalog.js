const names=['One Piece: Land of Wano','Jujutsu Kaisen','Attack on Titan','Fate/stay night: Unlimited Blade Works','Demon Slayer: Kimetsu no Yaiba','Frieren: Beyond Journey’s End','Solo Leveling','Your Name','Spirited Away','A Silent Voice']
const genres=['Action • Adventure • Fantasy','Action • Supernatural','Action • Drama','Fantasy • Action','Action • Fantasy','Fantasy • Adventure','Action • Fantasy','Romance • Fantasy','Adventure • Fantasy','Drama • Romance']
const desc=['Luffy and the Straw Hats join forces with the samurai of Wano to take down Kaido and free a country under siege.','A cursed relic pulls a high school student into the hidden world of jujutsu sorcerers.','When Titans breach the walls of his hometown, Eren joins the fight to reclaim the world outside.','A young mage summons a knight to fight beside him in the Holy Grail War.','Tanjiro takes up the sword to find a cure for his sister after a demon attack.','An elven mage retraces her party’s journey to understand the people she outlived.','After a deadly dungeon raid, Sung Jinwoo gains the power to level up beyond the limits of other hunters.','Two teenagers wake up in each other’s lives and search for a way to meet.','To save her parents, Chihiro takes a job at a bathhouse for spirits.','A former bully seeks out the deaf classmate he hurt and tries to make amends.']
const banners=[21,113415,16498,19603,101922,154587,151807,21519,199,20954]

const ids=names.map((_,i)=>i),movies=[7,8,9],offlineFeatures=[0,5,7,4,6],tabs={0:'Home',4:'Browse',3:'My List',5:'Profile'}

// The featured One Piece entry covers only the Land of Wano arc.
// Other featured titles use AniList counts, with offline defaults by media ID.
const episodeRanges={21:{first:892,last:1088}}
const offlineEpisodes={113415:24,16498:25,19603:13,199:1,20954:1,154587:28,21519:1,101922:26,151807:12}
const localPoster=i=>'art/poster-'+banners[i]+([151807,21519].includes(banners[i])?'.png':'.jpg')
const catalog=Object.fromEntries(ids.map(id=>({
 id,aniId:banners[id],episodes:offlineEpisodes[banners[id]],name:names[id],genres:genres[id].split(' • '),description:desc[id],
 duration:({21519:106,199:125})[banners[id]],
 year:[1999,2020,2013,2014,2019,2023,2024,2016,2001,2016][id],logo:logos[banners[id]],
 image:'art/'+banners[id]+'.jpg',position:[10,50,50,50,70,51,49,47,50,51][id],
 type:movies.includes(id)?'Movie':'Series',
 ...playback(banners[id])
})).map(item=>[item.id,item]))

