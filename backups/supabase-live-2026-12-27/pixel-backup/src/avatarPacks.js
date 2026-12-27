export const RARITIES = {
  uncommon: { label: "Uncommon", color: "#8ce6a4" },
  rare: { label: "Rare", color: "#77c8ff" },
  epic: { label: "Epic", color: "#c39bff" },
  legendary: { label: "Legendary", color: "#ffcf71" },
  mystical: { label: "Mystical", color: "#80efdf" },
  op: { label: "OP", color: "#ff86bd" },
};
export const PACK_CHANCE_DECIMALS = 4;
export const PACK_ROLL_SCALE = 100 * 10 ** PACK_CHANCE_DECIMALS;
const CHANCE_UNITS = PACK_ROLL_SCALE / 100;
const LOWER_RARITIES = ['uncommon', 'rare', 'epic', 'legendary'];
const LOWER_DEFAULTS = [60, 25, 10, 4];
export const PACK_ODDS_MIGRATION_KEY = 'packRarityOdds20261022';
export const BLOOKET_PACK_ODDS_MIGRATION_KEY = 'packBlooketOdds20261022';

/** Allocate whole draw slots, preserving the lower tiers' relative weights. */
export function harderPackChances(chances, mystical = 0.05) {
  const mysticalSlots = Math.round(mystical * CHANCE_UNITS);
  if (!Number.isInteger(mysticalSlots / 10) || mysticalSlots < 200 || mysticalSlots > 500)
    throw new Error('Invalid Mystical pack chance.');
  const opSlots = mysticalSlots / 10;
  const remaining = PACK_ROLL_SCALE - mysticalSlots - opSlots;
  let weights = LOWER_RARITIES.map(rarity => Number.isFinite(chances?.[rarity]) && chances[rarity] >= 0 ? chances[rarity] : 0);
  if (!weights.some(Boolean)) weights = LOWER_DEFAULTS;
  const total = weights.reduce((sum, value) => sum + value, 0);
  const shares = weights.map((weight, index) => {
    const exact = remaining * weight / total;
    return {index, slots: Math.floor(exact), fraction: exact - Math.floor(exact)};
  });
  let leftover = remaining - shares.reduce((sum, share) => sum + share.slots, 0);
  for (const share of [...shares].sort((a,b) => b.fraction - a.fraction || a.index - b.index)) {
    if (!leftover) break;
    share.slots++; leftover--;
  }
  return {...Object.fromEntries(LOWER_RARITIES.map((rarity,index) => [rarity, shares[index].slots / CHANCE_UNITS])), mystical: mysticalSlots / CHANCE_UNITS, op: opSlots / CHANCE_UNITS};
}

/** Keep the familiar lower tiers simple; the first tier absorbs the rare extras. */
export function balancedPackChances(mystical = 0.05) {
  const mysticalSlots = Math.round(mystical * CHANCE_UNITS);
  if (!Number.isInteger(mysticalSlots / 10) || mysticalSlots < 200 || mysticalSlots > 500)
    throw new Error('Invalid Mystical pack chance.');
  const opSlots = mysticalSlots / 10;
  const rareSlots = 20 * CHANCE_UNITS;
  const epicSlots = 4.5 * CHANCE_UNITS;
  const legendarySlots = 0.45 * CHANCE_UNITS;
  return {
    uncommon: (PACK_ROLL_SCALE - rareSlots - epicSlots - legendarySlots - mysticalSlots - opSlots) / CHANCE_UNITS,
    rare: 20,
    epic: 4.5,
    legendary: 0.45,
    mystical: mysticalSlots / CHANCE_UNITS,
    op: opSlots / CHANCE_UNITS,
  };
}

export const DEFAULT_PACK_CHANCES = balancedPackChances();
const tiers = [
  "uncommon",
  "uncommon",
  "uncommon",
  "uncommon",
  "rare",
  "rare",
  "epic",
  "legendary",
  "mystical",
  "op",
];
const definitions = [
  [
    "woodland",
    "Woodland Wilds",
    100,
    "#83ce99",
    "🌲",
    "Small paws. Big forest energy.",
    [
      ["🦝", "Moonlight Raccoon"],
      ["🦫", "Builder Beaver"],
      ["🦔", "Pocket Hedgehog"],
      ["🦌", "Meadow Deer"],
      ["🐿️", "Acorn Scout"],
      ["🦡", "Midnight Badger"],
      ["🦨", "Velvet Skunk"],
      ["🫎", "Northern Moose"],
      ["🐗", "Bramble Boar"],
      ["🦥", "Ancient Sloth"],
    ],
  ],
  [
    "safari",
    "Savannah Sun",
    125,
    "#e4be70",
    "🌅",
    "Meet the legends of the golden plains.",
    [
      ["🦁", "Sunbeam Lion"],
      ["🐘", "Gentle Giant"],
      ["🦒", "Skywatch Giraffe"],
      ["🦓", "Zigzag Zebra"],
      ["🦏", "Ironhide Rhino"],
      ["🦛", "River Hippo"],
      ["🐆", "Shadow Leopard"],
      ["🦬", "Thunder Bison"],
      ["🦧", "Canopy Sage"],
      ["🦍", "Silverback King"],
    ],
  ],
  [
    "ocean",
    "Deep Blue",
    150,
    "#69c9eb",
    "🌊",
    "Dive for a collection from the deep.",
    [
      ["🐬", "Wave Rider"],
      ["🐳", "Bubble Whale"],
      ["🐋", "Ocean Voyager"],
      ["🦈", "Reef Hunter"],
      ["🐠", "Coral Dancer"],
      ["🐡", "Spiky Puffer"],
      ["🦀", "Claw Captain"],
      ["🦞", "Crimson Lobster"],
      ["🦑", "Ink Phantom"],
      ["🪼", "Crystal Jelly"],
    ],
  ],
  [
    "sky",
    "Sky Riders",
    125,
    "#b4c8ff",
    "☁️",
    "A flock of colourful high flyers.",
    [
      ["🦅", "Summit Eagle"],
      ["🦉", "Twilight Owl"],
      ["🦜", "Jungle Parrot"],
      ["🦚", "Royal Peacock"],
      ["🦩", "Sunset Flamingo"],
      ["🦢", "Moonlit Swan"],
      ["🦆", "Puddle Duck"],
      ["🐦", "Bluebird Scout"],
      ["🐦‍🔥", "Solar Phoenix"],
      ["🐧", "Emperor Penguin"],
    ],
  ],
  [
    "farm",
    "Farmyard Friends",
    75,
    "#d9b992",
    "🌾",
    "Your cosy countryside collection.",
    [
      ["🐮", "Clover Cow"],
      ["🐷", "Puddle Pig"],
      ["🐔", "Sunrise Chicken"],
      ["🐣", "Golden Chick"],
      ["🐑", "Cloud Sheep"],
      ["🐐", "Mountain Goat"],
      ["🐴", "Chestnut Horse"],
      ["🐇", "Lucky Rabbit"],
      ["🐕", "Faithful Hound"],
      ["🐈", "Harvest Cat"],
    ],
  ],
  [
    "bugs",
    "Tiny Titans",
    100,
    "#b8d977",
    "🍃",
    "Tiny explorers with larger-than-life names.",
    [
      ["🦋", "Prism Butterfly"],
      ["🐝", "Honey Pilot"],
      ["🐞", "Lucky Ladybird"],
      ["🐜", "Trail Captain"],
      ["🪲", "Emerald Beetle"],
      ["🦗", "Meadow Musician"],
      ["🕷️", "Silk Weaver"],
      ["🦂", "Desert Guardian"],
      ["🪳", "Armour Scout"],
      ["🐛", "Jade Caterpillar"],
    ],
  ],
  [
    "prehistoric",
    "Lost World",
    175,
    "#b3cf88",
    "🌋",
    "Unearth creatures and ancient treasures.",
    [
      ["🦖", "Tiny Tyrant"],
      ["🦕", "Fern Grazer"],
      ["🐊", "Marsh Snapper"],
      ["🦎", "Stone Lizard"],
      ["🐢", "Mossback Turtle"],
      ["🐍", "Jungle Serpent"],
      ["🐉", "Ancient Dragon"],
      ["🦴", "Fossil Knight"],
      ["🥚", "Mystery Hatchling"],
      ["🪨", "Meteor Guardian"],
    ],
  ],
  [
    "space",
    "Cosmic Voyagers",
    200,
    "#b8a1ff",
    "🚀",
    "Launch a crew from another galaxy.",
    [
      ["🧑‍🚀", "Star Explorer"],
      ["🛸", "Orbit Visitor"],
      ["🛰️", "Signal Scout"],
      ["🌌", "Nebula Spirit"],
      ["🌠", "Shooting Star"],
      ["☄️", "Comet Runner"],
      ["🪐", "Ringed Monarch"],
      ["🌕", "Lunar Watcher"],
      ["🌞", "Solar Sovereign"],
      ["🤖", "Galactic Sentinel"],
    ],
  ],
  [
    "mythic",
    "Mythic Realms",
    250,
    "#e4a7e8",
    "✨",
    "A storybook pack full of magic.",
    [
      ["🦄", "Starlight Unicorn"],
      ["🧚", "Petal Fairy"],
      ["🧞", "Sapphire Genie"],
      ["🧜", "Pearl Mermaid"],
      ["🧝", "Forest Elf"],
      ["🧌", "Bridge Troll"],
      ["🧙‍♀️", "Moon Witch"],
      ["🧛", "Velvet Vampire"],
      ["🐲", "Jade Dragon"],
      ["👑", "Eternal Crown"],
    ],
  ],
  [
    "treats",
    "Sweet Street",
    100,
    "#f1a7be",
    "🍰",
    "Collect a deliciously playful new look.",
    [
      ["🍩", "Sprinkle Donut"],
      ["🧁", "Cloud Cupcake"],
      ["🍪", "Cookie Champion"],
      ["🍦", "Vanilla Swirl"],
      ["🍫", "Cocoa Knight"],
      ["🍭", "Rainbow Lollipop"],
      ["🍬", "Candy Comet"],
      ["🥨", "Pretzel Pal"],
      ["🧇", "Golden Waffle"],
      ["🍿", "Popcorn Superstar"],
    ],
  ],
  [
    "arcade",
    "Arcade Legends",
    150,
    "#92d9cd",
    "🎟️",
    "A celebration of your favourite pastimes.",
    [
      ["👾", "Pixel Invader"],
      ["🎮", "Console Captain"],
      ["🕹️", "Joystick Hero"],
      ["🎲", "Lucky Roller"],
      ["♟️", "Checkmate Shadow"],
      ["🧩", "Puzzle Pro"],
      ["🎯", "Bullseye Ace"],
      ["🪀", "Orbit Yo-Yo"],
      ["🎸", "Neon Rockstar"],
      ["🎧", "Legendary DJ"],
    ],
  ],
  [
    "royal",
    "Royal Relics",
    250,
    "#f4cc83",
    "⚜️",
    "Unlock treasures worthy of a throne.",
    [
      ["💎", "Crystal Regent"],
      ["🔮", "Oracle Orb"],
      ["🪄", "Enchanted Wand"],
      ["⚔️", "Dawn Duelist"],
      ["🛡️", "Royal Defender"],
      ["🏹", "Silver Archer"],
      ["🗝️", "Vault Keeper"],
      ["🏰", "Cloud Castle"],
      ["🧿", "Mystic Eye"],
      ["💫", "Astral Emperor"],
    ],
  ],
  ["cyber","Breakfast Club",25,"#ffcc85","🥐","A different breakfast favourite in every slot.",[["pixel:cyber-1","Butter Croissant"],["pixel:cyber-2","Sesame Bagel"],["pixel:cyber-3","Sunny-side Egg"],["pixel:cyber-4","Crispy Bacon"],["pixel:cyber-5","Toast Pal"],["pixel:cyber-6","Cereal Champion"],["pixel:cyber-7","Milk Buddy"],["pixel:cyber-8","Berry Smoothie"],["pixel:cyber-9","Golden Teapot"],["pixel:cyber-10","Honey Treasure"]]],
  ["frost","Toybox",25,"#ff9dc6","🧸","Unbox toys with their own shapes and personalities.",[["pixel:frost-1","Patchwork Bear"],["pixel:frost-2","Sky Kite"],["pixel:frost-3","Little Locomotive"],["pixel:frost-4","Pocket Racer"],["pixel:frost-5","Rainbow Roller"],["pixel:frost-6","Court Champion"],["pixel:frost-7","Orbit Disc"],["pixel:frost-8","Strike Star"],["pixel:frost-9","Party Piñata"],["pixel:frost-10","Royal Nesting Dolls"]]],
  ["storm","Garden Party",25,"#9de6a5","🌻","Grow a collection of colourful garden discoveries.",[["pixel:storm-1","Little Sprout"],["pixel:storm-2","Wild Herb"],["pixel:storm-3","Meadow Shamrock"],["pixel:storm-4","Lucky Clover"],["pixel:storm-5","Desert Cactus"],["pixel:storm-6","Sunbeam Flower"],["pixel:storm-7","Spring Tulip"],["pixel:storm-8","Crimson Rose"],["pixel:storm-9","Golden Blossom"],["pixel:storm-10","Celestial Lotus"]]],
  ["treasure","Gadget Garage",25,"#89c8ff","💡","Collect clever gadgets, from tiny sparks to big ideas.",[["pixel:treasure-1","Bright Idea"],["pixel:treasure-2","Power Cell"],["pixel:treasure-3","Socket Scout"],["pixel:treasure-4","Retro TV"],["pixel:treasure-5","Snapshot Pro"],["pixel:treasure-6","Trail Compass"],["pixel:treasure-7","Hotline Hero"],["pixel:treasure-8","Code Captain"],["pixel:treasure-9","Timekeeper"],["pixel:treasure-10","Sands of Infinity"]]]
];
export const PACKS = definitions.map(
  ([id, name, price, color, value, description],index) => ({
    id: "pack-" + id,
    type: "pack",
    name,
    price:[20,25,25,20,20,20,25,30,30,20,25,30,25,25,25,30][index],
    color,
    value,
    description,
    chances: balancedPackChances(index<12?Math.round((0.02+index*0.03/11)*1000)/1000:[0.022,0.027,0.033,0.048][index-12]),
  }),
);
export const PACK_AVATARS = definitions.flatMap(([packId, , , , , , avatars]) =>
  avatars.map(([value, name], index) => ({
    id: `avatar-${packId}-${index + 1}`,
    type: "avatar",
    packId: "pack-" + packId,
    name,
    value,
    rarity: tiers[index],
    price: 0,
    description: `${RARITIES[tiers[index]].label} · ${PACKS.find((p) => p.id === "pack-" + packId).name}`,
  })),
);
export function eligiblePackItems(packId, items) {
  return items.filter(
    (i) => i.type === "avatar" && i.packId === packId && !i.hidden,
  );
}
export function validPackChances(chances) {
  return (
    chances &&
    typeof chances === "object" &&
    !Array.isArray(chances) &&
    Object.keys(chances).length === 6 &&
    Object.keys(RARITIES).every(
      (r) =>
        typeof chances[r] === "number" &&
        Number.isFinite(chances[r]) &&
        chances[r] >= 0 &&
        chances[r] <= 100 &&
        Math.abs(chances[r] * CHANCE_UNITS - Math.round(chances[r] * CHANCE_UNITS)) < 1e-7,
    ) &&
    Object.values(chances).reduce((s, v) => s + Math.round(v * CHANCE_UNITS), 0) ===
      PACK_ROLL_SCALE
  );
}
export function packOdds(chances = DEFAULT_PACK_CHANCES) {
  return Object.entries(RARITIES).map(([rarity, meta]) => ({
    rarity,
    ...meta,
    chance: chances[rarity],
  }));
}
export function packReady(items, chances) {
  return (
    validPackChances(chances) &&
    Object.keys(RARITIES).every(
      (r) => chances[r] === 0 || items.some((i) => i.rarity === r),
    )
  );
}
export function choosePackRarity(chances, roll) {
  if (
    !validPackChances(chances) ||
    !Number.isInteger(roll) ||
    roll < 0 ||
    roll >= PACK_ROLL_SCALE
  )
    throw new Error("Invalid pack draw");
  let n = roll;
  for (const rarity of Object.keys(RARITIES)) {
    n -= Math.round(chances[rarity] * CHANCE_UNITS);
    if (n < 0) return rarity;
  }
}

/** Upgrade saved pack overrides once without changing any other shop settings. */
export async function migratePackRarityOdds(db) {
  return db.transaction(async () => {
    if (await db.prepare('SELECT 1 FROM settings WHERE key=?').get(PACK_ODDS_MIGRATION_KEY)) return false;
    const row = await db.prepare("SELECT value FROM settings WHERE key='itemOverrides'").get();
    const overrides = JSON.parse(row?.value || '{}');
    let changed = false;
    for (const pack of PACKS) {
      const entry = overrides[pack.id];
      if (entry && Object.hasOwn(entry, 'chances')) {
        entry.chances = harderPackChances(entry.chances, pack.chances.mystical);
        changed = true;
      }
    }
    if (changed) await db.prepare("UPDATE settings SET value=? WHERE key='itemOverrides'").run(JSON.stringify(overrides));
    await db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(PACK_ODDS_MIGRATION_KEY, 'true');
    return true;
  });
}

/** Apply the revised lower-tier balance once, including already-migrated packs. */
export async function migrateBlooketPackOdds(db) {
  return db.transaction(async () => {
    if (await db.prepare('SELECT 1 FROM settings WHERE key=?').get(BLOOKET_PACK_ODDS_MIGRATION_KEY)) return false;
    const row = await db.prepare("SELECT value FROM settings WHERE key='itemOverrides'").get();
    const overrides = JSON.parse(row?.value || '{}');
    let changed = false;
    for (const pack of PACKS) {
      const entry = overrides[pack.id];
      if (entry && Object.hasOwn(entry, 'chances')) {
        entry.chances = balancedPackChances(pack.chances.mystical);
        changed = true;
      }
    }
    if (changed) await db.prepare("UPDATE settings SET value=? WHERE key='itemOverrides'").run(JSON.stringify(overrides));
    await db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(BLOOKET_PACK_ODDS_MIGRATION_KEY, 'true');
    return true;
  });
}

// Fixed resale values do not depend on client prices or admin shop discounts.
export function avatarSellPrice(item){
 if(item?.type!=='avatar')return 0;
 if(item.packId)return {uncommon:10,rare:25,epic:60,legendary:150,mystical:400,op:1000}[item.rarity]||0;
 return Math.max(1,Math.floor((item.price||0)/2));
}
