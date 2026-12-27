export const COSMETIC_PRICE_MIGRATION='cosmeticPrices3to7k20261024';
export async function migrateCosmeticPrices(db,items) {
  return db.transaction(async()=>{
    if(await db.prepare('SELECT 1 FROM settings WHERE key=?').get(COSMETIC_PRICE_MIGRATION))return false;
    const row=await db.prepare("SELECT value FROM settings WHERE key='itemOverrides'").get();
    const overrides=JSON.parse(row?.value||'{}');
    let changed=false;
    for(const item of items){
      if(!['theme','profile-banner'].includes(item.type))continue;
      const entry=overrides[item.id];
      if(entry&&Object.hasOwn(entry,'price')&&(!Number.isSafeInteger(entry.price)||entry.price<3000||entry.price>7000)){
        delete entry.price;changed=true;
      }
    }
    if(changed)await db.prepare("UPDATE settings SET value=? WHERE key='itemOverrides'").run(JSON.stringify(overrides));
    await db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(COSMETIC_PRICE_MIGRATION,'true');
    return true;
  });
}
