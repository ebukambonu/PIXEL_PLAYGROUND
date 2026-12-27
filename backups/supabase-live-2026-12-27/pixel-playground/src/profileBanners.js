// Profile banners are static artwork: gradients and small CSS patterns only.
// No remote images or animation loops are needed to render them.
export const DEFAULT_PROFILE_BANNER = 'arcade';

export const PROFILE_BANNERS = [
  {id:'arcade',name:'Arcade Grid',description:'Mint pixels across a midnight arcade.',colors:['#17382f','#26344e','#111628'],pattern:'grid'},
  {id:'cyber',name:'Cyber Circuit',description:'Electric cyan paths through a dark circuit.',colors:['#06465a','#162149','#0a1429'],pattern:'circuits'},
  {id:'aurora',name:'Northern Lights',description:'Soft green and violet light over the horizon.',colors:['#174c45','#57387a','#101c36'],pattern:'aurora'},
  {id:'synthwave',name:'Synthwave',description:'Pink neon and violet skies after dark.',colors:['#69254f','#39265e','#19142d'],pattern:'grid'},
  {id:'starlight',name:'Starlight',description:'A quiet constellation of blue and gold.',colors:['#203e70','#34234f','#101728'],pattern:'stars'},
  {id:'sunset',name:'Pixel Sunset',description:'Peach and coral above a purple horizon.',colors:['#a4484f','#633257','#281d41'],pattern:'sunset'},
  {id:'ocean',name:'Ocean Depths',description:'Rolling turquoise layers beneath the surface.',colors:['#07566c','#176778','#102a48'],pattern:'waves'},
  {id:'ember',name:'Ember Forge',description:'Warm copper and orange against charcoal.',colors:['#783122','#b15c2d','#261b27'],pattern:'geo'},
  {id:'forest',name:'Emerald Forest',description:'Deep green peaks and fresh woodland tones.',colors:['#1f5944','#4d6c42','#142b32'],pattern:'mountains'},
  {id:'toxic',name:'Toxic Reactor',description:'Acid green energy inside a graphite grid.',colors:['#405b20','#1a4140','#14202b'],pattern:'circuits'},
  {id:'royal',name:'Royal Prism',description:'Amethyst facets with a bright silver edge.',colors:['#4a357c','#73476e','#202343'],pattern:'geo'},
  {id:'gold',name:'Golden Hour',description:'Golden rays for a legendary collection.',colors:['#85632a','#57432c','#25243a'],pattern:'sunset'},
  {id:'glitch',name:'Glitch Arcade',description:'Cyan and hot-pink fragments across a midnight screen.',colors:['#154451','#57285b','#16172c'],pattern:'glitch',price:5000},
  {id:'monochrome',name:'Checkmate',description:'Silver checkerboard tiles with a charcoal finish.',colors:['#4a5361','#313947','#151922'],pattern:'checker',price:5500},
  {id:'honeycomb',name:'Neon Hive',description:'Mint-lit honeycomb panels over deep violet.',colors:['#16564b','#3b2b65','#121e2c'],pattern:'hex',price:6000},
  {id:'magma',name:'Magma Shards',description:'Copper and scarlet crystal shards in dark stone.',colors:['#7c3028','#9b4a32','#291c2a'],pattern:'shards',price:6500},
  {id:'frost',name:'Frostbite',description:'Icy blue facets cut across a frozen night.',colors:['#285a78','#3c7790','#1a2946'],pattern:'frost',price:7000},
  {id:'vapor',name:'Vapor Horizon',description:'A pastel sun above a violet arcade horizon.',colors:['#5d347c','#32647a','#252149'],pattern:'horizon',price:7500},
  {id:'midnight',name:'Midnight City',description:'Golden windows beneath a deep blue skyline.',colors:['#253e65','#333653','#131d31'],pattern:'skyline',price:8000},
  {id:'eclipse',name:'Crimson Eclipse',description:'A rose-gold halo against a crimson sky.',colors:['#6d243d','#4a254d','#211a36'],pattern:'eclipse',price:8500},
  {id:'candy',name:'Candy Pixel',description:'Pink and violet pixel tiles with a sweet arcade glow.',colors:['#74395d','#653d7b','#302649'],pattern:'pixels',price:9000},
  {id:'sakura',name:'Sakura Circuit',description:'Soft pink petals against plum and indigo.',colors:['#74405a','#4a355d','#252844'],pattern:'petals',price:9500},
  {id:'storm',name:'Thunder Strike',description:'Bright lightning cuts through an ultramarine sky.',colors:['#314b82','#4b3c78','#1a2544'],pattern:'bolts',price:10000},
  {id:'abyss',name:'Abyssal Crown',description:'Bronze-edged scales across a deep teal sea.',colors:['#17535a','#3e514f','#152833'],pattern:'scales',price:7500},
  {id:'electric-lime',name:'Electric Lime',description:'Lime rays and turquoise energy.',colors:['#4ecb24','#04a7ab','#284eba'],pattern:'burst',price:5000},
  {id:'coral-crush',name:'Coral Crush',description:'Coral, peach and pink party shapes.',colors:['#f55370','#fca052','#b33fbf'],pattern:'sprinkles',price:5500},
  {id:'aqua-splash',name:'Aqua Splash',description:'Bright pool-blue ripples and mint.',colors:['#00bfcf','#32c8a2','#3978e5'],pattern:'ripples',price:6000},
  {id:'sunset-pop',name:'Sunset Pop',description:'Orange sunshine meets hot-pink stripes.',colors:['#f57b26','#e94296','#7854da'],pattern:'rays',price:6500},
  {id:'orchid-pop',name:'Orchid Pop',description:'Violet diamonds in a candy-pink sky.',colors:['#cb4cdc','#7761ec','#ed64a2'],pattern:'diamonds',price:7000},
  {id:'candy-rush',name:'Candy Rush',description:'A lively scatter of pink and aqua dots.',colors:['#ea53b0','#7b62d8','#36b6d3'],pattern:'dots',price:7500},
  {id:'cobalt-burst',name:'Cobalt Burst',description:'Electric-blue geometry with cyan flashes.',colors:['#316bed','#00b8da','#8b53e2'],pattern:'crosses',price:8000},
  {id:'citrus-flare',name:'Citrus Flare',description:'Lemon, lime and orange chevrons.',colors:['#d4ab09','#73bd24','#ec862d'],pattern:'chevrons',price:8500},
  {id:'halloween',name:'Pumpkin Night',description:'Halloween orange and violet under a midnight sky.',colors:['#c16b19','#723b9e','#211629'],pattern:'stars',price:5000},
  {id:'christmas',name:'Festive Lights',description:'Christmas evergreen, berry red and golden starlight.',colors:['#13633f','#8c2944','#233447'],pattern:'stars',price:5500},
  {id:'summer',name:'Summer Splash',description:'Sunshine yellow, coral and turquoise waves.',colors:['#e7ab27','#f27b64','#14aab5'],pattern:'waves',price:6000},
  {id:'easter',name:'Spring Egg Hunt',description:'Easter pastel petals in lavender and mint.',colors:['#b47fcd','#7fcdb2','#e7afba'],pattern:'petals',price:6500},
].map((banner,index)=>{
  const previousPrice=banner.price??(index===0?0:5000+(index-1)*500);
  return {...banner,price:index===0?0:3000+Math.round((previousPrice-5000)*0.8/100)*100,itemId:'banner-'+banner.id};
});

const banners = new Map(PROFILE_BANNERS.map(banner => [banner.id,banner]));
export function validProfileBanner(value) {
  return typeof value === 'string' && banners.has(value);
}
export function getProfileBanner(value) {
  return banners.get(value) || banners.get(DEFAULT_PROFILE_BANNER);
}
