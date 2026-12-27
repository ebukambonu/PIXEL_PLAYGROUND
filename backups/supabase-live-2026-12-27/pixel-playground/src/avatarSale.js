import {avatarSellPrice} from './avatarPacks.js';
import {coinBalanceAfter} from './coins.js';

const SALE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/** Sell a chosen number of copies atomically with an optional retry receipt. */
export async function sellAvatars({db, user, body, items, fail, audit}) {
  if (!user) fail('Sign in to sell avatars.', 401);
  const item = items.find(item => item.id === body?.item && item.type === 'avatar');
  if (!item) fail('Avatar not found.', 404);
  const quantity = body.quantity === undefined ? 1 : body.quantity;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 2_147_483_647)
    fail('Choose a whole number of copies to sell.');
  if (body.keepOne !== undefined && typeof body.keepOne !== 'boolean')fail('Invalid duplicate sale option.');
  if (body.requestId !== undefined && (typeof body.requestId !== 'string' || !SALE_ID.test(body.requestId)))
    fail('Invalid sale request.');
  if (body.expectedValue !== undefined && (!Number.isSafeInteger(body.expectedValue) || body.expectedValue < 0))
    fail('Invalid sale value.');

  return db.transaction(async () => {
    if (body.requestId) {
      const receipt = await db.prepare('SELECT * FROM avatar_sales WHERE request_id=?').get(body.requestId);
      if (receipt) {
        const receiptQuantity = receipt.quantity ?? 1;
        if (receipt.user_id !== user.id || receipt.item_id !== item.id || receiptQuantity !== quantity ||
            (body.expectedValue !== undefined && body.expectedValue * quantity !== receipt.coins))
          fail('Sale request already used.', 409);
        return {coins:receipt.coins, total:receipt.coins, quantity:receiptQuantity, replayed:true,
          message:'Previous sale confirmed. No extra copies sold.'};
      }
    }

    const protection=await db.prepare('SELECT locked FROM blook_preferences WHERE user_id=? AND item_id=?').get(user.id,item.id);
    if(protection?.locked)fail('This avatar is locked. Unlock it in your backpack before selling.',409);
    const price = avatarSellPrice(item);
    if (body.expectedValue !== undefined && body.expectedValue !== price)
      fail('The sale value changed. Check the price and try again.', 409);
    const total = price * quantity;
    if (!Number.isSafeInteger(total) || total < 1)
      fail('This sale amount is too large to store exactly.');
    const account = await db.prepare('SELECT coins FROM users WHERE id=?').get(user.id);
    if (!account) fail('Account not found.', 404);
    coinBalanceAfter(account.coins, total, fail);
    const owned = await db.prepare('SELECT quantity FROM inventory WHERE user_id=? AND item_id=?').get(user.id, item.id);
    if (!owned || owned.quantity < quantity)
      fail('You do not own enough copies of this avatar.');

    if(body.keepOne&&owned.quantity-quantity<1)fail('Your duplicate count changed. Review the sale again to keep one copy.',409);

    if (owned.quantity > quantity) {
      await db.prepare('UPDATE inventory SET quantity=quantity-? WHERE user_id=? AND item_id=?').run(quantity, user.id, item.id);
    } else {
      await db.prepare('DELETE FROM inventory WHERE user_id=? AND item_id=?').run(user.id, item.id);
      // Classic and pack avatars can share an emoji. An equipped value and its
      // style remain valid while any equivalent collectible is still owned.
      const equivalentIds = new Set(items.filter(other => other.type === 'avatar' && other.id !== item.id && other.value === item.value).map(other => other.id));
      const remaining = equivalentIds.size ? await db.prepare('SELECT item_id FROM inventory WHERE user_id=? AND quantity>0').all(user.id) : [];
      if (!remaining.some(row => equivalentIds.has(row.item_id))) {
        await db.prepare("UPDATE users SET avatar=CASE WHEN avatar=? THEN '👾' ELSE avatar END WHERE id=?").run(item.value, user.id);
        await db.prepare('DELETE FROM blook_styles WHERE user_id=? AND avatar=?').run(user.id, item.value);
      }
    }
    await db.prepare('UPDATE users SET coins=coins+? WHERE id=?').run(total, user.id);
    if (body.requestId)
      await db.prepare('INSERT INTO avatar_sales(request_id,user_id,item_id,coins,quantity) VALUES (?,?,?,?,?)')
        .run(body.requestId, user.id, item.id, total, quantity);
    if (audit) await audit(user.id, 'avatar sold', {item:item.id, coins:total, quantity});
    return {coins:total, total, quantity, replayed:false,
      message:`Sold ${quantity} ${quantity === 1 ? 'copy' : 'copies'} for ${total} coins.`};
  });
}
