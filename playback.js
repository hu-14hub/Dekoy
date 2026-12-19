const sources=['watch/GRVDQ1G4R/the-land-of-wano-to-the-samurai-country-where-cherry-blossoms-flutter','series/GRDV0019R/jujutsu-kaisen','series/GR751KNZY/attack-on-titan','series/GY8V11X7Y/fatestay-night-unlimited-blade-works','series/GY5P48XEY/demon-slayer-kimetsu-no-yaiba','series/GG5H5XQX4/frieren-beyond-journeys-end','series/GDKHZEJ0K/solo-leveling','series/G9VHN9PK3/your-name','https://www.netflix.com/title/60023642','series/GP5HJ84XV/a-silent-voice']
const providerById=new Map(bannersForPlayback())
function bannersForPlayback(){
 return [21,113415,16498,19603,101922,154587,151807,21519,199,20954].map((id,i)=>[id,{
  provider:i===8?'Netflix':'Crunchyroll',
  url:i===8?sources[i]:'https://www.crunchyroll.com/'+sources[i]
 }])
}
function playback(id){return providerById.get(id)||null}
