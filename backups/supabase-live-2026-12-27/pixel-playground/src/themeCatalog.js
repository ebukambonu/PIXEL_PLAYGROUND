import {EVENT_THEMES} from './eventCatalog.js';
export const DEFAULT_WEBSITE_THEME='welcome';
export function isDefaultWebsiteTheme(value){return !value||['midnight','playground',DEFAULT_WEBSITE_THEME].includes(value);}
export function resolveWebsiteTheme(value){return isDefaultWebsiteTheme(value)?DEFAULT_WEBSITE_THEME:value;}
export const DEFAULT_PLAYGROUND_PALETTE={animated:false,effect:'',a:'#18796e',b:'#eab58a',c:'#8b77af'};
const prefixes=['Aurora','Nebula','Cyber','Prismatic','Solar','Lunar','Quantum','Spectral','Cosmic','Infinity'];
const suffixes=['Cascade','Pulse','Mirage','Eclipse','Tempest','Horizon','Odyssey','Vortex','Radiance','Crown'];
const ORIGINAL_THEMES=Array.from({length:100},(_,i)=>({id:`theme-prism-${String(i+1).padStart(3,'0')}`,type:'theme',value:`prism-${String(i+1).padStart(3,'0')}`,name:`${prefixes[Math.floor(i/10)]} ${suffixes[i%10]}`,price:10000+Math.round(i*150/99)*100,color:`hsl(${i*137.508%360} 85% 70%)`,description:`Prestige ${i+1}/100 · ${i%10<3?'Animated colour-changing':'Static colour'} theme.`,animated:i%10<3}));
const animatedSelections=[
 [0,'Aurora Drift','aurora','Flowing ribbons of northern lights.'],
 [1,'Solar Reactor','solar','A rotating reactor of golden rays.'],
 [2,'Matrix Circuit','matrix','A scrolling green digital grid.'],
 [10,'Tidal Dream','ocean','Overlapping waves rolling across the screen.'],
 [11,'Nebula Bloom','nebula','Clouds of cosmic colour drift apart.'],
 [12,'Laser Rush','laser','Fast diagonal neon laser beams.'],
 [20,'Molten Core','lava','Glowing lava pools expand and contract.'],
 [21,'Star Voyager','stars','Layers of stars glide through space.'],
 [22,'Neon Rain','rain','Luminous rain streaks fall through the dark.'],
 [30,'Infinity Portal','portal','Concentric portal rings breathe in and out.'],
 [31,'Holographic Scan','hologram','A holographic scanline sweeps across the page.'],
 [32,'Circuit Sprint','circuit','Two circuit grids travel in opposite directions.'],
 [40,'Pixel Festival','confetti','Colourful pixel tiles dance diagonally.'],
 [41,'Lunar Eclipse','eclipse','A bright halo travels across a dark moon.'],
 [42,'Prism Spectrum','spectrum','A sweeping rainbow spectrum cycles across the screen.']
];
const staticSelections=[3,4,5,13,14,15,23,24,25,33,34,35,43,44,45];
// Price the original selection before retiring items so surviving themes keep
// their existing prices, names and inventory identities.
const PRICED_PRESTIGE_THEMES=[...animatedSelections.map(([index,name,effect,description])=>({...ORIGINAL_THEMES[index],name,effect,description,animated:true})),...staticSelections.map(index=>({...ORIGINAL_THEMES[index],animated:false,description:'A rich static colour theme.'}))].map((theme,index)=>({...theme,price:5000+Math.round(index*50/29)*100}));
export const FORMER_ANIMATED_THEMES=PRICED_PRESTIGE_THEMES.filter(theme=>theme.animated);
// This legacy export is the active website-theme catalog used by the API.
export const VIBRANT_THEMES=[
 ['electric-lime','Electric Lime','#b7ff36','#16e8a2','#37bfff'],
 ['coral-crush','Coral Crush','#ff826e','#ffc847','#ff4d9d'],
 ['aqua-splash','Aqua Splash','#3aebff','#59ffb2','#7a88ff'],
 ['sunset-pop','Sunset Pop','#ffad42','#ff6ba9','#ad85ff'],
 ['orchid-pop','Orchid Pop','#e997ff','#9b7bff','#ff95c8'],
 ['candy-rush','Candy Rush','#ff80d5','#79e7ff','#b6ff8e'],
 ['cobalt-burst','Cobalt Burst','#78b2ff','#40e5ff','#dc98ff'],
 ['citrus-flare','Citrus Flare','#fff05a','#b6ff56','#ffad62'],
 ['coastal-air', 'Coastal Air', '#177c8b', '#68b5ba', '#e0ba7b'],
 ['peach-garden', 'Peach Garden', '#b65346', '#de9577', '#779e72'],
 ['lavender-cloud', 'Lavender Cloud', '#7656a6', '#a388c6', '#569e9a'],
 ['forest-lodge', 'Forest Lodge', '#9fd0ab', '#d5b884', '#83b9ba'],
 ['velvet-night', 'Velvet Night', '#c2a0f0', '#e9a7be', '#8cbbdb'],
 ['golden-hour', 'Golden Hour', '#efc17d', '#e89a82', '#c2b1df'],
 ['mint-morning', 'Mint Morning', '#277965', '#dbab78', '#749ab0'],
 ['slate-studio', 'Slate Studio', '#45667c', '#9eabbd', '#d3aa7b'],
 ['berry-soda', 'Berry Soda', '#f3a6c8', '#c5aff0', '#a8d6db'],
 ['ocean-depths', 'Ocean Depths', '#90d8e3', '#a1c0ee', '#d6c8a0'],
].map(([id,name,a,b,c],index)=>({id:'theme-vibrant-'+id,type:'theme',value:'vibrant-'+id,name,price:3000+index*500,color:a,description:'Bold static colours with a bright arcade accent.',animated:false,palette:{animated:false,effect:'',a,b,c}}));
export const ANIMATED_THEMES=[...PRICED_PRESTIGE_THEMES.filter(theme=>!theme.animated).map((theme,index,all)=>({...theme,price:3000+Math.round(index*40/(all.length-1))*100})),...VIBRANT_THEMES];
const activeThemeIds=new Set(ANIMATED_THEMES.map(theme=>theme.id));
const curatedThemes=new Map(PRICED_PRESTIGE_THEMES.map(theme=>[theme.id,theme]));
export const RETIRED_THEMES=ORIGINAL_THEMES.filter(theme=>!activeThemeIds.has(theme.id)).map(theme=>curatedThemes.get(theme.id)||theme);
export const FORMER_THEME_REMOVAL_KEY='formerAnimatedThemesRevoked20261022';

// Revoke only the fifteen formerly animated products. Keep unrelated inventory,
// coin balances and purchase history intact, and commit the receipt last.
export async function migrateFormerThemeRemoval(db){
  return db.transaction(async()=>{
    if(await db.prepare('SELECT 1 FROM settings WHERE key=?').get(FORMER_THEME_REMOVAL_KEY))return false;
    const slots=FORMER_ANIMATED_THEMES.map(()=>'?').join(',');
    await db.prepare(`DELETE FROM inventory WHERE item_id IN (${slots})`).run(...FORMER_ANIMATED_THEMES.map(theme=>theme.id));
    await db.prepare(`UPDATE users SET theme='midnight' WHERE theme IN (${slots})`).run(...FORMER_ANIMATED_THEMES.map(theme=>theme.value));
    await db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(FORMER_THEME_REMOVAL_KEY,'true');
    return true;
  });
}
// Historical palette values stay parseable; website rendering is always static.
export function themePalette(value){const event=EVENT_THEMES.find(t=>t.value===value);if(event)return event.palette;if(value==='playground'||value===DEFAULT_WEBSITE_THEME)return DEFAULT_PLAYGROUND_PALETTE;const vibrant=VIBRANT_THEMES.find(theme=>theme.value===value);if(vibrant)return vibrant.palette;const index=ORIGINAL_THEMES.findIndex(t=>t.value===value);if(index<0)return null;const hue=index*137.508%360;return {animated:false,effect:'',a:`hsl(${hue} 85% 70%)`,b:`hsl(${(hue+70+index%5*15)%360} 85% 72%)`,c:`hsl(${(hue+190)%360} 85% 70%)`};}
export function animatedPalette(value){const palette=themePalette(value);return palette?.animated?palette:null;}
