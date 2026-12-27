export const utcDay = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);
export const previousUtcDay = day => new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

export function nextDailyStreak({ current = 0, best = 0, lastDay = null, day, claimedDays = [] }) {
  if (lastDay === day) return { current, best: Math.max(best, current), lastDay: day };
  let streak = 1;
  if (lastDay === previousUtcDay(day)) streak = current + 1;
  else if (!lastDay) {
    const history = new Set(claimedDays);
    let cursor = previousUtcDay(day);
    while (history.has(cursor)) { streak += 1; cursor = previousUtcDay(cursor); }
  }
  return { current: streak, best: Math.max(best, streak), lastDay: day };
}
