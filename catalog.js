const names=['One Piece: Land of Wano','Jujutsu Kaisen','Attack on Titan','Fate/stay night: Unlimited Blade Works','Demon Slayer: Kimetsu no Yaiba','Frieren: Beyond Journey’s End','Solo Leveling','Your Name','Spirited Away','A Silent Voice']
const genres=['Action • Adventure • Fantasy','Action • Supernatural','Action • Drama','Fantasy • Action','Action • Fantasy','Fantasy • Adventure','Action • Fantasy','Romance • Fantasy','Adventure • Fantasy','Drama • Romance']
const desc=['Luffy and the Straw Hats join forces with the samurai of Wano to take down Kaido and free a country under siege.','A cursed relic pulls a high school student into the hidden world of jujutsu sorcerers.','When Titans breach the walls of his hometown, Eren joins the fight to reclaim the world outside.','A young mage summons a knight to fight beside him in the Holy Grail War.','Tanjiro takes up the sword to find a cure for his sister after a demon attack.','An elven mage retraces her party’s journey to understand the people she outlived.','After a deadly dungeon raid, Sung Jinwoo gains the power to level up beyond the limits of other hunters.','Two teenagers wake up in each other’s lives and search for a way to meet.','To save her parents, Chihiro takes a job at a bathhouse for spirits.','A former bully seeks out the deaf classmate he hurt and tries to make amends.']
const banners=[21,113415,16498,19603,101922,154587,151807,21519,199,20954]
const sources=['watch/GRVDQ1G4R/the-land-of-wano-to-the-samurai-country-where-cherry-blossoms-flutter','series/GRDV0019R/jujutsu-kaisen','series/GR751KNZY/attack-on-titan','series/GY8V11X7Y/fatestay-night-unlimited-blade-works','series/GY5P48XEY/demon-slayer-kimetsu-no-yaiba','series/GG5H5XQX4/frieren-beyond-journeys-end','series/GDKHZEJ0K/solo-leveling','series/G9VHN9PK3/your-name','https://www.netflix.com/title/60023642','series/GP5HJ84XV/a-silent-voice']
const ids=names.map((_,i)=>i),movies=[7,8,9],features=[0,5,7,4,6],tabs=['Home','Series','Movies','My List','Search']

// Local transparent title treatments, keyed by the same anime ID as the banners.
const logos={
 21:'one-piece.png',
 154587:'frieren.png',
 21519:'your-name.png',
 101922:'demon-slayer.png',
 151807:'solo-leveling.png'
}
const catalog=ids.map(id=>({
 id,name:names[id],genres:genres[id].split(' • '),description:desc[id],
 logo:logos[banners[id]],
 image:'art/'+banners[id]+'.jpg',position:[10,50,50,50,70,51,49,47,50,51][id],
 type:movies.includes(id)?'Movie':'Series',
 provider:id===8?'Netflix':'Crunchyroll',
 url:id===8?sources[id]:'https://www.crunchyroll.com/'+sources[id]
}))

