// Keep every coin amount exact when JavaScript and PostgreSQL exchange numbers.
// There is no gameplay wallet cap; unsafe integers cannot be stored accurately.
export function validCoinAmount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function coinBalanceAfter(balance, delta, fail) {
  const next = balance + delta;
  if (!validCoinAmount(balance) || !Number.isSafeInteger(delta) || !validCoinAmount(next))
    fail('This coin amount is too large to store exactly.');
  return next;
}
