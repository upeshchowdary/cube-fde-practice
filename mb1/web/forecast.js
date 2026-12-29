// Looks ahead: how much stock a product has on any future day.
// The status and the order quantities come from Python. This file only draws them forward in time.

/** Stock if nothing is ordered. */
export function stockIfNothing(product, day) {
  return Math.max(0, product.on_hand - product.daily_units * day);
}

/** The day the next delivery arrives if the seller follows the plan. */
export function firstDelivery(product, settings) {
  if (product.order_quantity) return product.lead_time_days;
  return product.days_of_cover - settings.safety_days; // ordered on time, so it arrives with the safety days left
}

/**
 * Stock if the seller follows the plan: order today where needed, and later always on time.
 * Each delivery brings the stock back up to the days an order should last.
 */
export function stockIfPlanned(product, day, settings) {
  const { daily_units: daily } = product;
  if (daily === 0) return product.on_hand;
  const first = firstDelivery(product, settings);
  if (day < first) return stockIfNothing(product, day);
  const between = Math.max(1, settings.cover_days - settings.safety_days); // days from one delivery to the next
  return daily * (settings.cover_days - ((day - first) % between));
}

/** Sales missed up to a day. */
function missedUntil(product, day) {
  return Math.max(0, Math.ceil(Math.round((product.daily_units * day - product.on_hand) * 1e6) / 1e6));
}

/** For every day: how many products are empty and how many sales are missed, in both futures. */
export function lookAhead(products, settings, days) {
  const empty = () => new Array(days + 1).fill(0);
  const nothing = { out: empty(), missed: empty() };
  const plan = { out: empty(), missed: empty() };
  for (const product of products) {
    if (product.days_of_cover === null) continue;
    const { days_of_cover: cover, lead_time_days: lead } = product;
    for (let day = 0; day <= days; day += 1) {
      const missed = missedUntil(product, day);
      nothing.missed[day] += missed;
      if (day >= cover) nothing.out[day] += 1;
      if (product.missed_units > 0) {
        plan.missed[day] += Math.min(missed, product.missed_units);
        if (day >= cover && day < lead) plan.out[day] += 1;
      }
    }
  }
  return { nothing, plan };
}
