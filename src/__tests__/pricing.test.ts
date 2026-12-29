import { describe, it, expect } from 'vitest';
import {
  CHECKIN_TYPES, ADDONS, MANUAL_DISCOUNTS, PRICE_CHANGES,
  checkinTypePrice, isKnownCheckinType, isKnownAddon, isKnownDiscount,
  computeCheckinAmount, describeCheckinExtras, parseCheckinExtras, grantsBalance,
  INTERNATIONAL_CARD_FEE_PCT,
  areAddonQuantitiesValid, MAX_ADDON_QUANTITY,
} from '../lib/pricing';

/** A day outside every promotion window, so the base rules show through. */
const ORDINARY = '2026-06-15';
/** Inside the National Day window (2026-08-30 → 2026-09-03). */
const PROMO_DAY = '2026-09-01';

describe('beverage quantities', () => {
  it('lists Oatmilk as a quantity-based drink at 12,000 VND', () => {
    expect(ADDONS).toContainEqual({
      name: 'Oatmilk', price: 12_000, rental: false, group: 'Food & Drinks', quantity: true,
    });
    expect(computeCheckinAmount({ date: ORDINARY, addons: ['Oatmilk'] }).amount).toBe(12_000);
  });

  it('prices every drink while keeping rental discounts off beverages', () => {
    const price = computeCheckinAmount({ date: ORDINARY, addons: ['Pocari', 'Pocari', 'Pocari', 'Shoes Rental'], discount: 'referral', referral: { discount_pct: 20, rental_discount_pct: 50 } });
    expect(price.amount).toBe(64_000);
    expect(price.retail_addons).toBe(54_000);
  });

  it('records quantities compactly and restores the original billable items', () => {
    const addons = ['Pocari', 'Pocari', 'Pocari', 'Ionlife', 'Ionlife'];
    const price = computeCheckinAmount({ date: ORDINARY, addons, payment_method: 'International Card' });
    expect(price.amount).toBe(76_220);
    const trail = describeCheckinExtras(addons, price);
    expect(trail).toContain('Pocari x3, Ionlife x2');
    expect(parseCheckinExtras(trail)).toEqual(addons);
  });

  it('keeps single drinks and older repeated-name records compatible', () => {
    const price = computeCheckinAmount({ date: ORDINARY, addons: ['Pocari'] });
    expect(describeCheckinExtras(['Pocari'], price)).toBe('Pocari');
    expect(parseCheckinExtras('Pocari, Pocari, Shoes Rental')).toEqual(['Pocari', 'Pocari', 'Shoes Rental']);
    expect(parseCheckinExtras('Pocari x0, Pocari x100000000, Unknown x2')).toEqual([]);
  });

  it('keeps the server quantity limit consistent with saved-trail parsing', () => {
    const addons = Array.from({ length: MAX_ADDON_QUANTITY }, () => 'Pocari');
    expect(areAddonQuantitiesValid(addons)).toBe(true);
    expect(parseCheckinExtras(`Pocari x${MAX_ADDON_QUANTITY}`)).toEqual(addons);
    expect(areAddonQuantitiesValid([...addons, 'Pocari'])).toBe(false);
  });
});

describe('the price list', () => {
  it('prices every product it lists, and nothing it does not', () => {
    expect(checkinTypePrice('Day Pass – Adult')).toBe(160_000);
    expect(checkinTypePrice('Membership – 12 Months')).toBe(9_850_000);
    expect(checkinTypePrice('Not A Product')).toBe(0);
  });

  it('names the Shingo PT punch card and charges 3,000,000 before January 2027', () => {
    expect(isKnownCheckinType('10 PT Punches – Shingo PT')).toBe(true);
    expect(checkinTypePrice('10 PT Punches – Shingo PT')).toBe(3_000_000);
    expect(checkinTypePrice('10 PT Punches – Shingo PT', '2026-12-31')).toBe(3_000_000);
    expect(checkinTypePrice('10 PT Punches – Shingo PT', '2027-01-01')).toBe(3_500_000);
  });

  it('recognises its own products, add-ons and discounts', () => {
    expect(isKnownCheckinType('Day Pass – Kid')).toBe(true);
    expect(isKnownCheckinType('Day Pass - Kid')).toBe(false);  // hyphen, not en dash
    expect(isKnownAddon('Shoes Rental')).toBe(true);
    expect(isKnownAddon('Free Beer')).toBe(false);
    expect(isKnownDiscount('')).toBe(true);
    expect(isKnownDiscount('referral')).toBe(true);
    expect(isKnownDiscount('day30')).toBe(true);
    expect(isKnownDiscount('day90')).toBe(false);
  });

  it('splits add-ons into gear rental and retail stock', () => {
    const rentals = ADDONS.filter(a => a.rental).map(a => a.name);
    expect(rentals).toEqual([
      'Shoes Rental',
      'Chalk Bag Rental (1 person)',
      'Chalk Bag Rental (2 people)',
      'Chalk Bag Rental (3+ people)',
    ]);
  });

  it('lists every chalk bag tier as its own product, cheapest first', () => {
    const tiers = ADDONS.filter(a => a.tier?.of === 'Chalk Bag Rental');
    expect(tiers.map(a => a.price)).toEqual([15_000, 20_000, 25_000]);
    // The form submits one tier by name, so each has to be billable on its own.
    for (const t of tiers) expect(isKnownAddon(t.name)).toBe(true);
  });

  it('assigns every add-on to a column the check-in form can render', () => {
    for (const a of ADDONS) expect(['Climbing', 'Food & Drinks']).toContain(a.group);
  });

  it('holds whole-VND prices throughout — no fractional dong', () => {
    for (const t of CHECKIN_TYPES) expect(Number.isInteger(t.price)).toBe(true);
    for (const a of ADDONS)        expect(Number.isInteger(a.price)).toBe(true);
  });
});

describe('computeCheckinAmount — no discount', () => {
  it('charges the list price for a plain day pass', () => {
    const p = computeCheckinAmount({ date: ORDINARY, checkin_type: 'Day Pass – Adult' });
    expect(p.amount).toBe(160_000);
    expect(p.base_discount_pct).toBe(0);
  });

  it('adds add-ons at full price', () => {
    const p = computeCheckinAmount({
      date: ORDINARY,
      checkin_type: 'Day Pass – Adult',
      addons: ['Shoes Rental', 'Pocari'],
    });
    expect(p.amount).toBe(160_000 + 20_000 + 18_000);
    expect(p.rental_addons).toBe(20_000);
    expect(p.retail_addons).toBe(18_000);
  });

  it('costs nothing when nothing was bought — a punch-card visit', () => {
    expect(computeCheckinAmount({ date: ORDINARY }).amount).toBe(0);
  });

  it('ignores an add-on that is not on the price list rather than guessing', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', addons: ['Free Beer'],
    });
    expect(p.amount).toBe(160_000);
  });

  it('prices an unknown product at zero rather than inventing a figure', () => {
    expect(computeCheckinAmount({ date: ORDINARY, checkin_type: 'Season Ticket' }).amount).toBe(0);
  });
});

describe('computeCheckinAmount — hand-picked discounts', () => {
  it.each([
    ['day30',      30, 112_000],
    ['day40',      40,  96_000],
    ['lasthour50', 50,  80_000],
  ])('%s takes %i%% off the base price', (discount, pct, expected) => {
    const p = computeCheckinAmount({ date: ORDINARY, checkin_type: 'Day Pass – Adult', discount });
    expect(p.amount).toBe(expected);
    expect(p.base_discount_pct).toBe(pct);
  });

  it('leaves add-ons at full price under a percentage discount', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'day30',
      addons: ['Shoes Rental', 'Socks'],
    });
    expect(p.amount).toBe(112_000 + 20_000 + 10_000);
  });

  it('takes the birthday discount off the whole bill, add-ons included', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'birthday',
      addons: ['Shoes Rental'],
    });
    expect(p.amount).toBe(160_000 + 20_000 - 20_000);
    expect(p.flat_discount).toBe(20_000);
  });

  it('never lets the birthday discount push a small bill below zero', () => {
    const p = computeCheckinAmount({ date: ORDINARY, addons: ['Socks'], discount: 'birthday' });
    expect(p.amount).toBe(0);
  });
});

describe('computeCheckinAmount — referral and promo codes', () => {
  const CODE = { discount_pct: 10, rental_discount_pct: 50 };

  it('takes the code’s percentage off the base price', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral', referral: CODE,
    });
    expect(p.amount).toBe(144_000);
  });

  it('cuts gear rental by the code’s rental percentage but never retail stock', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral', referral: CODE,
      addons: ['Shoes Rental', 'Chalk Bag Rental (1 person)', 'Pocari'],
    });
    //     base 144,000 + rental (20,000 + 15,000) halved + Pocari at full price
    expect(p.amount).toBe(144_000 + 17_500 + 18_000);
    expect(p.rental_discount_pct).toBe(50);
  });

  it('leaves rentals at full price for a code that gives no rental cut', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral',
      referral: { discount_pct: 10, rental_discount_pct: 0 },
      addons: ['Shoes Rental'],
    });
    expect(p.amount).toBe(144_000 + 20_000);
  });

  it('discounts nothing when the code never resolved — an unverified code is not a discount', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral', referral: null,
    });
    expect(p.amount).toBe(160_000);
  });
});

describe('computeCheckinAmount — automatic promotions', () => {
  it('applies the National Day cut on its own when no discount is picked', () => {
    const p = computeCheckinAmount({ date: PROMO_DAY, checkin_type: 'Day Pass – Adult' });
    expect(p.amount).toBe(144_000);         // 10% off
    expect(p.promo?.id).toBe('national-day-2026');
    expect(p.promo_overridden).toBe(false);
  });

  it('cuts memberships by their own 5%, not the day-pass 10%', () => {
    const p = computeCheckinAmount({ date: PROMO_DAY, checkin_type: 'Membership – 1 Month' });
    expect(p.amount).toBe(1_187_500);
  });

  it('charges the list price outside the window', () => {
    expect(
      computeCheckinAmount({ date: '2026-08-29', checkin_type: 'Day Pass – Adult' }).amount,
    ).toBe(160_000);
  });

  it('lets a hand-picked discount replace the promo rather than stack on it', () => {
    const p = computeCheckinAmount({
      date: PROMO_DAY, checkin_type: 'Day Pass – Adult', discount: 'day30',
    });
    expect(p.amount).toBe(112_000);         // 30%, not 30% + 10%
    expect(p.base_discount_pct).toBe(30);
    expect(p.promo_pct).toBe(10);
    expect(p.promo_overridden).toBe(true);
  });

  it('reports a promo the picked discount displaced, even when that costs more', () => {
    // A 5% membership promo beats no discount but loses to a 30% radio — and a
    // code worth less than the promo is exactly the case staff need warning about.
    const p = computeCheckinAmount({
      date: PROMO_DAY, checkin_type: 'Membership – 1 Month', discount: 'referral',
      referral: { discount_pct: 1, rental_discount_pct: 0 },
    });
    expect(p.amount).toBeGreaterThan(1_187_500);
    expect(p.promo_overridden).toBe(true);
  });

  it('leaves punch cards at list price and reports their bonus punches instead', () => {
    const p = computeCheckinAmount({ date: PROMO_DAY, checkin_type: '10 Punches – Adult' });
    expect(p.amount).toBe(1_400_000);
    expect(p.promo_bonus_punches).toBe(2);
  });

  it('still reports bonus punches when a discount displaced the price cut', () => {
    // Bonus punches are what the card contains, not a cut off its price, so no
    // discount choice can displace them.
    const p = computeCheckinAmount({
      date: PROMO_DAY, checkin_type: '20 Punches – Adult', discount: 'day30',
    });
    expect(p.promo_bonus_punches).toBe(5);
  });
});

describe('computeCheckinAmount — arithmetic', () => {
  it('takes exactly 5% off a base price, not 50%', () => {
    const p = computeCheckinAmount({
      date: ORDINARY,
      checkin_type: 'Membership – 1 Month',
      discount: 'referral',
      referral: { discount_pct: 5, rental_discount_pct: 0 },
    });
    expect(p.amount).toBe(1_187_500);
    expect(p.base_discount_pct).toBe(5);
  });

  it('returns whole dong for every product under every fixed discount', () => {
    for (const t of CHECKIN_TYPES) {
      for (const d of ['', ...MANUAL_DISCOUNTS.map(m => m.id)]) {
        const p = computeCheckinAmount({ date: ORDINARY, checkin_type: t.value, discount: d });
        expect(Number.isInteger(p.amount)).toBe(true);
      }
    }
  });

  it('never returns a negative amount', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral',
      referral: { discount_pct: 100, rental_discount_pct: 100 },
      addons: ['Shoes Rental'],
    });
    expect(p.amount).toBe(0);
  });
});

describe('computeCheckinAmount — international card surcharge', () => {
  it('adds the surcharge to a bill paid by international card', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', payment_method: 'International Card',
    });
    expect(INTERNATIONAL_CARD_FEE_PCT).toBe(3);
    expect(p.amount).toBe(164_800);
    expect(p.card_fee).toBe(4_800);
    expect(p.card_fee_pct).toBe(3);
  });

  it.each(['Cash', 'Local Card', 'Local Bank Transfer', undefined])(
    'adds nothing for %s', (payment_method) => {
      const p = computeCheckinAmount({ date: ORDINARY, checkin_type: 'Day Pass – Adult', payment_method });
      expect(p.amount).toBe(160_000);
      expect(p.card_fee).toBe(0);
    });

  it('charges the surcharge on the discounted bill, add-ons included', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'day30',
      addons: ['Shoes Rental'], payment_method: 'International Card',
    });
    // (112,000 + 20,000) × 1.03
    expect(p.amount).toBe(135_960);
  });

  it('rounds the surcharge to whole dong', () => {
    const p = computeCheckinAmount({ date: ORDINARY, addons: ['Pocari'], payment_method: 'International Card' });
    expect(p.card_fee).toBe(540);
    expect(Number.isInteger(p.amount)).toBe(true);
  });

  it('records the surcharge in the add-on trail, which still parses back to the add-ons', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', addons: ['Shoes Rental'],
      payment_method: 'International Card',
    });
    const trail = describeCheckinExtras(['Shoes Rental'], p);
    expect(trail).toBe('Shoes Rental, International card fee: 3% (5,400 ₫)');
    expect(parseCheckinExtras(trail)).toEqual(['Shoes Rental']);
  });
});

describe('describeCheckinExtras', () => {
  it('lists the add-ons bought', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', addons: ['Shoes Rental', 'Pocari'],
    });
    expect(describeCheckinExtras(['Shoes Rental', 'Pocari'], p)).toBe('Shoes Rental, Pocari');
  });

  it('names the discount that moved the price', () => {
    const p = computeCheckinAmount({ date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'day40' });
    expect(describeCheckinExtras([], p)).toContain('Discount: 40% discount');
  });

  it('records a rental cut, which no column on the row carries', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral',
      referral: { discount_pct: 10, rental_discount_pct: 50 }, addons: ['Shoes Rental'],
    });
    expect(describeCheckinExtras(['Shoes Rental'], p)).toContain('Rental discount: 50%');
  });

  it('does not mention a rental cut when nothing was rented', () => {
    const p = computeCheckinAmount({
      date: ORDINARY, checkin_type: 'Day Pass – Adult', discount: 'referral',
      referral: { discount_pct: 10, rental_discount_pct: 50 },
    });
    expect(describeCheckinExtras([], p)).not.toContain('Rental discount');
  });

  it('records a promo that applied', () => {
    const p = computeCheckinAmount({ date: PROMO_DAY, checkin_type: 'Day Pass – Adult' });
    expect(describeCheckinExtras([], p)).toBe('Promo: National Day Special – 10% off');
  });

  it('claims no price cut for a promo a discount displaced, but keeps the punches', () => {
    const p = computeCheckinAmount({
      date: PROMO_DAY, checkin_type: '10 Punches – Adult', discount: 'day30',
    });
    const trail = describeCheckinExtras([], p);
    expect(trail).toContain('+2 bonus punches');
    expect(trail).not.toContain('% off');
  });

  it('drops anything not on the price list rather than repeating it back', () => {
    const p = computeCheckinAmount({ date: ORDINARY, checkin_type: 'Day Pass – Adult' });
    expect(describeCheckinExtras(['Free Beer'], p)).toBe('');
  });
});

// ── The trail, read back ──────────────────────────────────────────────────────
// The edit form re-ticks its add-on boxes from the stored trail, so what
// describeCheckinExtras writes has to survive the round trip.
describe('parseCheckinExtras', () => {
  it('recovers a plain add-on list', () => {
    expect(parseCheckinExtras('Shoes Rental, Pocari')).toEqual(['Shoes Rental', 'Pocari']);
  });

  it('returns nothing for an empty or absent trail', () => {
    expect(parseCheckinExtras('')).toEqual([]);
    expect(parseCheckinExtras(undefined as any)).toEqual([]);
  });

  it('keeps the tier that was actually sold', () => {
    expect(parseCheckinExtras('Chalk Bag Rental (3+ people)')).toEqual(['Chalk Bag Rental (3+ people)']);
  });

  it('ignores the discount, promo and override notes around the add-ons', () => {
    const p = computeCheckinAmount({
      date: PROMO_DAY, checkin_type: 'Day Pass – Adult',
      addons: ['Shoes Rental', 'Socks'], discount: 'day40',
    });
    const trail = [describeCheckinExtras(['Shoes Rental', 'Socks'], p), 'Manual amount (price list: 99 ₫)'].join(', ');
    expect(parseCheckinExtras(trail)).toEqual(['Shoes Rental', 'Socks']);
  });

  it('round-trips every add-on on the price list', () => {
    const names = ADDONS.map((a) => a.name);
    const p = computeCheckinAmount({ date: ORDINARY, checkin_type: 'Day Pass – Adult', addons: names });
    expect(parseCheckinExtras(describeCheckinExtras(names, p))).toEqual(names);
  });
});

// ── Which sales credit an account ─────────────────────────────────────────────
describe('grantsBalance', () => {
  it('is true for punch cards, PT punches and memberships', () => {
    expect(grantsBalance('10 Punches – Adult')).toBe(true);
    expect(grantsBalance('20 Punches – Adult')).toBe(true);
    expect(grantsBalance('10 PT Punches – Shingo PT')).toBe(true);
    expect(grantsBalance('Membership – 12 Months')).toBe(true);
  });

  it('is false for a day pass, which admits and nothing more', () => {
    expect(grantsBalance('Day Pass – Adult')).toBe(false);
    expect(grantsBalance('Day Pass – Kid')).toBe(false);
  });

  it('is false for an empty or unknown product', () => {
    expect(grantsBalance('')).toBe(false);
    expect(grantsBalance('Free Pass')).toBe(false);
  });

  it('covers every product whose group credits something', () => {
    // A new punch or membership product must be caught without editing this list.
    CHECKIN_TYPES.forEach((t) => {
      const credits = /Punches|Membership/.test(t.group);
      expect(grantsBalance(t.value)).toBe(credits);
    });
  });
});

describe('scheduled price changes', () => {
  it('keeps the old prices up to 31 Dec 2026 and switches on 1 Jan 2027', () => {
    expect(checkinTypePrice('Day Pass – Adult', '2026-12-31')).toBe(160_000);
    expect(checkinTypePrice('Day Pass – Adult', '2027-01-01')).toBe(175_000);
    expect(checkinTypePrice('Membership – 12 Months', '2026-12-31')).toBe(9_850_000);
    expect(checkinTypePrice('Membership – 12 Months', '2027-01-01')).toBe(10_150_000);
    expect(checkinTypePrice('20 Punches – Adult', '2027-06-01')).toBe(2_750_000);
  });

  it('charges the new Shingo PT punch card price from 1 January 2027', () => {
    expect(checkinTypePrice('10 PT Punches – Shingo PT', '2027-01-01')).toBe(3_500_000);
  });

  it('bills a check-in at the price in force on its own date', () => {
    const before = computeCheckinAmount({ date: '2026-12-31', checkin_type: 'Day Pass – Student' });
    const after  = computeCheckinAmount({ date: '2027-01-01', checkin_type: 'Day Pass – Student' });
    expect(before.amount).toBe(120_000);
    expect(after.amount).toBe(135_000);
  });

  it('only names real products, at whole-dong prices, in date order', () => {
    for (const change of PRICE_CHANGES) {
      for (const [name, price] of Object.entries(change.prices)) {
        expect(isKnownCheckinType(name)).toBe(true);
        expect(Number.isInteger(price)).toBe(true);
      }
    }
    const dates = PRICE_CHANGES.map(c => c.from);
    expect([...dates].sort()).toEqual(dates);
  });
});
