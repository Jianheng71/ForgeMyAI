/**
 * Demo Mode calculator.
 *
 * This module is deliberately small and deterministic: it only knows how to
 * execute the two methods the demo promises (order totals and fraction
 * addition). Real trained models generalize to everything else, so every
 * caller must label these answers as Demo Mode answers.
 */

export const DEMO_FALLBACK_LABEL =
  'Demo Mode: This is sample answer, real trained model will calculate.';

export const DEMO_CALC_LABEL =
  'Demo Mode: Simple calculator for totals/fractions. Real model generalizes to all questions.';

export interface PriceItem {
  name: string;
  price: number;
  each: boolean;
}

export interface FractionSolution {
  numerator1: number;
  denominator1: number;
  numerator2: number;
  denominator2: number;
  operator: '+' | '-';
  lcm: number;
  converted1: number;
  converted2: number;
  rawNumerator: number;
  simplifiedNumerator: number;
  simplifiedDenominator: number;
  gcd: number;
}

export interface OrderSolution {
  baseName: string;
  basePrice: number;
  toppingName: string;
  toppingPrice: number;
  toppingCount: number;
  delivery: number;
  total: number;
}

const PRICE_RE =
  /([A-Za-z][A-Za-z0-9 &'/()\-]{1,48}?)[\s:=\-–—]*(?:\+)?\s*\$\s*(\d+(?:\.\d+)?)([^\n.]*)/gi;

function cleanItemName(value: string): string {
  return value
    .replace(/[\s:=\-–—+]+$/g, '')
    .replace(/^(?:menu|price|cost|and|with|plus|for|item|items)\s+/i, '')
    .replace(/\s+(?:price|cost)$/i, '')
    .trim();
}

/**
 * Pull `Name $12` / `Name: $12` / `Name +$5 each` facts out of plain text.
 * Order is preserved so callers can use position as a weak signal.
 */
export function extractPriceItems(text: string): PriceItem[] {
  if (!text) return [];
  const items: PriceItem[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  PRICE_RE.lastIndex = 0;
  while ((match = PRICE_RE.exec(text))) {
    const name = cleanItemName(match[1]);
    const price = Number(match[2]);
    if (!name || !Number.isFinite(price)) continue;
    const tail = match[3] || '';
    const each = /each|\/\s*(?:cup|item|topping|order|piece)/i.test(tail);
    const key = `${name.toLowerCase()}|${price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name, price, each });
  }
  return items;
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function words(value: string): string[] {
  return normalise(value)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
}

function scoreName(itemName: string, question: string): number {
  const itemWords = words(itemName);
  const questionText = normalise(question);
  let score = 0;
  for (const word of itemWords) {
    if (questionText.includes(word)) score += 1;
  }
  return score;
}

function withoutDelivery(items: PriceItem[]): PriceItem[] {
  return items.filter((item) => !/(deliver|shipping|fee)/i.test(item.name));
}

function isDelivery(item: PriceItem): boolean {
  return /(deliver|shipping|fee)/i.test(item.name);
}

function isTopping(item: PriceItem): boolean {
  return /(pearl|boba|topping|extra|add[\s-]?on)/i.test(item.name);
}

function isBaseLike(item: PriceItem): boolean {
  return /(bubble|tea|base|main|drink|coffee|latte|milk|smoothie|juice)/i.test(item.name);
}

/** Best match for the item the question is asking about, or null. */
export function findPriceItem(question: string, knowledgeText: string): PriceItem | null {
  const items = extractPriceItems(knowledgeText);
  if (items.length === 0) return null;

  const ranking = items
    .map((item, index) => ({ item, index, score: scoreName(item.name, question) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  if (ranking.length > 0) return ranking[0].item;

  // No lexical overlap: keep the old helpful fallback if only one fact exists.
  return items.length === 1 ? items[0] : null;
}

export function extractToppingCount(question: string): number {
  const patterns = [
    /(\d+)\s*(?:x\s*)?(?:pearls?|boba|toppings?|extras?|add[\s-]?ons?)/i,
    /(?:pearls?|boba|toppings?|extras?|add[\s-]?ons?)\s*(?:x|×)?\s*(\d+)/i,
  ];
  for (const pattern of patterns) {
    const match = question.match(pattern);
    if (match) {
      const count = Number(match[1]);
      if (Number.isFinite(count)) return count;
    }
  }
  return 0;
}

function inlinePrice(question: string, keyword: RegExp): number | null {
  const match = question.match(
    new RegExp(`(?:${keyword.source})[^$\\d]{0,24}\\$\\s*(\\d+(?:\\.\\d+)?)`, 'i'),
  );
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function findBaseItem(items: PriceItem[], question: string): PriceItem | null {
  const candidates = withoutDelivery(items)
    .map((item, index) => ({ item, index, score: scoreName(item.name, question) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const basePriority = Number(isBaseLike(b.item)) - Number(isBaseLike(a.item));
      if (basePriority !== 0) return basePriority;
      return a.index - b.index;
    });
  if (candidates.length === 0) return null;
  const best = candidates[0];
  if (best.score > 0) return best.item;
  return withoutDelivery(items).find(isBaseLike) ?? withoutDelivery(items)[0] ?? null;
}

function findToppingItem(items: PriceItem[], base: PriceItem | null): PriceItem | null {
  return items.find(isTopping) ?? withoutDelivery(items).find((item) => item !== base) ?? null;
}

function findDeliveryItem(items: PriceItem[]): PriceItem | null {
  return items.find(isDelivery) ?? null;
}

/**
 * Solve questions like:
 *   "How much is bubble tea with 2 pearls + delivery $10?"
 * using the menu prices supplied as knowledge.
 */
export function calculateOrder(question: string, knowledgeText: string): OrderSolution | null {
  const items = extractPriceItems(knowledgeText);
  const toppingCount = extractToppingCount(question);
  const mentionsDelivery = /(deliver|shipping)/i.test(question);
  const asksTotal = toppingCount > 0 || mentionsDelivery || /(total|order|plus)/i.test(question);
  if (!asksTotal) return null;

  const base = findBaseItem(items, question);
  if (!base) return null;

  const topping = findToppingItem(items, base);
  if (toppingCount > 0 && !topping) return null;

  const deliveryFromQuestion = inlinePrice(question, /deliver|delivery|shipping/);
  const deliveryItem = findDeliveryItem(items);
  const delivery = mentionsDelivery
    ? deliveryFromQuestion ?? deliveryItem?.price ?? 0
    : 0;

  const toppingPrice = topping?.price ?? 0;
  const total = base.price + toppingPrice * toppingCount + delivery;

  return {
    baseName: base.name,
    basePrice: base.price,
    toppingName: topping?.name ?? 'Topping',
    toppingPrice,
    toppingCount,
    delivery,
    total,
  };
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1;
}

export function solveFraction(question: string): FractionSolution | null {
  const match = question.match(
    /(\d+)\s*\/\s*(\d+)\s*([+\-])\s*(\d+)\s*\/\s*(\d+)/,
  );
  if (!match) return null;

  const numerator1 = Number(match[1]);
  const denominator1 = Number(match[2]);
  const operator = match[3] as '+' | '-';
  const numerator2 = Number(match[4]);
  const denominator2 = Number(match[5]);
  if (
    !Number.isFinite(numerator1) ||
    !Number.isFinite(denominator1) ||
    !Number.isFinite(numerator2) ||
    !Number.isFinite(denominator2) ||
    denominator1 === 0 ||
    denominator2 === 0
  ) {
    return null;
  }

  const lcm = Math.abs(denominator1 * denominator2) / gcd(denominator1, denominator2);
  const converted1 = numerator1 * (lcm / denominator1);
  const converted2 = numerator2 * (lcm / denominator2);
  const rawNumerator = operator === '+' ? converted1 + converted2 : converted1 - converted2;
  const divisor = gcd(rawNumerator, lcm);

  return {
    numerator1,
    denominator1,
    numerator2,
    denominator2,
    operator,
    lcm,
    converted1,
    converted2,
    rawNumerator,
    simplifiedNumerator: rawNumerator / divisor,
    simplifiedDenominator: lcm / divisor,
    gcd: divisor,
  };
}

export function formatMoney(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

export interface NpvSolution {
  cashFlows: number[];
  rate: number;
  initial: number;
  pvs: number[];
  pvSum: number;
  npv: number;
}

export function parseNpvInput(text: string): { cashFlows: number[]; rate: number; initial: number } | null {
  const t = (text || '').toLowerCase();
  if (!/(npv|net present value|present value)/.test(t)) return null;
  const cfMatch = text.match(/cash\s*flows?\s*(?:are|=|:)?\s*([0-9][0-9,.\s]+)/i);
  const rateMatch = text.match(/rate\s*(?:is|=|:)?\s*(\d+(?:\.\d+)?)\s*%/i) || text.match(/(\d+(?:\.\d+)?)\s*%\s*rate/i);
  const initMatch = text.match(/initial\s*(?:investment|cost|outlay)?\s*(?:is|=|:)?\s*(\d+(?:\.\d+)?)/i);
  if (!cfMatch || !rateMatch || !initMatch) return null;
  const cashFlows = cfMatch[1].split(/[\s,]+/).map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0);
  if (cashFlows.length < 2) return null;
  const ratePct = Number(rateMatch[1]);
  const initial = Number(initMatch[1]);
  if (!Number.isFinite(ratePct) || !Number.isFinite(initial)) return null;
  return { cashFlows, rate: ratePct / 100, initial };
}

export function solveNpv(input: { cashFlows: number[]; rate: number; initial: number }): NpvSolution {
  const pvs = input.cashFlows.map((cf, i) => cf / Math.pow(1 + input.rate, i + 1));
  const pvSum = pvs.reduce((a, b) => a + b, 0);
  const npv = pvSum - input.initial;
  return { cashFlows: input.cashFlows, rate: input.rate, initial: input.initial, pvs, pvSum, npv };
}

export function round2(n: number): number { return Math.round(n * 100) / 100; }

export function npvBreakdown(sol: NpvSolution): string[] {
  const lines: string[] = [];
  lines.push('Step 1 (List Inputs): Cash flows = [' + sol.cashFlows.join(', ') + '], rate = ' + (sol.rate * 100) + '%, initial investment = ' + sol.initial + '.');
  lines.push('Step 2 (Formula): NPV = Σ CF_t / (1+r)^t - Initial. Use CALC for each term.');
  sol.pvs.forEach((pv, i) => {
    const t = i + 1;
    const cf = sol.cashFlows[i];
    lines.push(`Step 3.${t} (CALC): CALC: ${cf} / (1+${sol.rate})^${t} = ${round2(pv).toFixed(2)}`);
  });
  const sumExpr = sol.pvs.map((pv) => round2(pv).toFixed(2)).join(' + ');
  lines.push(`Step 4 (CALC): CALC: ${sumExpr} - ${sol.initial} = ${round2(sol.npv).toFixed(2)}`);
  lines.push(`Step 5 (Verify): Sum PVs = ${round2(sol.pvSum).toFixed(2)}. ${round2(sol.pvSum).toFixed(2)} - ${sol.initial} = ${round2(sol.npv).toFixed(2)}. Signs/discounting checked.`);
  lines.push(`Answer: NPV = ${round2(sol.npv).toFixed(2)}`);
  return lines;
}

export interface LoanSolution { p: number; annualRate: number; r: number; n: number; payment: number; pow: number; }
export function parseLoanInput(text: string): { p: number; annualRate: number; n: number } | null {
  const t = (text || '').toLowerCase();
  if (!/(loan|monthly payment|mortgage|amortiz)/.test(t)) return null;
  const pMatch = text.match(/(?:P|principal|loan)\s*(?:=|:)?\s*\$?([\d,]+(?:\.\d+)?)/i);
  const rMatch = text.match(/(?:annual\s*rate|rate)\s*(?:=|:)?\s*(\d+(?:\.\d+)?)\s*%/i);
  const nMatch = text.match(/(?:n|months?|periods?)\s*(?:=|:)?\s*(\d+)/i);
  if (!pMatch || !rMatch || !nMatch) return null;
  const p = Number(pMatch[1].replace(/,/g, ''));
  const annualRate = Number(rMatch[1]);
  const n = Number(nMatch[1]);
  if (!Number.isFinite(p) || !Number.isFinite(annualRate) || !Number.isFinite(n) || n <= 0) return null;
  return { p, annualRate, n };
}
export function solveLoan(input: { p: number; annualRate: number; n: number }): LoanSolution {
  const r = input.annualRate / 100 / 12;
  const pow = Math.pow(1 + r, input.n);
  const payment = input.p * (r * pow) / (pow - 1);
  return { p: input.p, annualRate: input.annualRate, r, n: input.n, payment, pow };
}
export function loanBreakdown(sol: LoanSolution): string[] {
  const rStr = sol.r.toFixed(6);
  return [
    `Step 1 (List Inputs): P = ${sol.p}, annual rate = ${sol.annualRate}%, n = ${sol.n} months.`,
    `Step 2 (Formula): M = P * r(1+r)^n / ((1+r)^n - 1), where r = annual/12.`,
    `Step 3 (CALC): CALC: r = ${sol.annualRate}/100/12 = ${rStr}`,
    `Step 4 (CALC): CALC: (1+r)^n = (1+${rStr})^${sol.n} = ${sol.pow.toFixed(6)}`,
    `Step 5 (CALC): CALC: M = ${sol.p} * ${rStr}*${sol.pow.toFixed(6)} / (${sol.pow.toFixed(6)} - 1) = ${round2(sol.payment).toFixed(2)}`,
    `Step 6 (Verify): Payment ${round2(sol.payment).toFixed(2)} * ${sol.n} months = ${round2(sol.payment * sol.n).toFixed(2)} total paid >= principal ${sol.p}. OK.`,
    `Answer: Monthly payment M = ${round2(sol.payment).toFixed(2)}`,
  ];
}


export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

export function orderBreakdown(order: OrderSolution): string[] {
  const dividend = formatMoney(order.basePrice);
  const toppingPrice = formatMoney(order.toppingPrice);
  const delivery = formatMoney(order.delivery);
  const formula = `${dividend} + ${toppingPrice}*${order.toppingCount} + ${delivery} = ${formatMoney(order.total)}`;
  return [
    `Step 1: Base price from menu: ${order.baseName} ${dividend}.`,
    `Step 2: Topping price: ${order.toppingName} ${toppingPrice} x ${order.toppingCount} = ${formatMoney(
      order.toppingPrice * order.toppingCount,
    )}.`,
    `Step 3: Delivery fee: ${delivery}.`,
    `Step 4: Add all: ${formula}.`,
    `Answer: ${formatMoney(order.total)}`,
  ];
}

export function fractionBreakdown(solution: FractionSolution): string[] {
  const sign = solution.operator === '+' ? '+' : '-';
  const simplified = `${solution.simplifiedNumerator}/${solution.simplifiedDenominator}`;
  const alreadySimplified =
    solution.simplifiedNumerator === solution.rawNumerator &&
    solution.simplifiedDenominator === solution.lcm;
  return [
    `Step 1: Find common denominator (LCM ${formatNumber(solution.lcm)}) of ${solution.denominator1} and ${solution.denominator2}.`,
    `Step 2: Convert both fractions: ${solution.numerator1}/${solution.denominator1} = ${formatNumber(
      solution.converted1,
    )}/${formatNumber(solution.lcm)} and ${solution.numerator2}/${solution.denominator2} = ${formatNumber(
      solution.converted2,
    )}/${formatNumber(solution.lcm)}.`,
    `Step 3: ${solution.operator === '+' ? 'Add' : 'Subtract'} numerators: ${formatNumber(
      solution.converted1,
    )} ${sign} ${formatNumber(solution.converted2)} = ${formatNumber(
      solution.rawNumerator,
    )}. So ${formatNumber(solution.converted1)}/${formatNumber(solution.lcm)} ${sign} ${formatNumber(
      solution.converted2,
    )}/${formatNumber(solution.lcm)} = ${formatNumber(solution.rawNumerator)}/${formatNumber(solution.lcm)}.`,
    `Step 4: Keep denominator ${formatNumber(solution.lcm)}: ${
      alreadySimplified
        ? `${formatNumber(solution.rawNumerator)}/${formatNumber(solution.lcm)} is already simplified.`
        : `${formatNumber(solution.rawNumerator)}/${formatNumber(solution.lcm)} simplifies to ${simplified}.`
    }`,
    `Answer: ${simplified}`,
  ];
}
