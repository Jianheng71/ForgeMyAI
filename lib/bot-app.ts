import { CreateInput, Persona, QAPair } from './types';
import {
  DEMO_CALC_LABEL,
  DEMO_FALLBACK_LABEL,
  calculateOrder,
  extractPriceItems,
  findPriceItem,
  formatMoney,
  fractionBreakdown,
  orderBreakdown,
  solveFraction,
} from './demo-calc';

export interface BotAppPayload {
  input: CreateInput;
  persona: Persona;
  samples: QAPair[];
  extraPairs: QAPair[];
  knowledgeText?: string;
}

export type DemoAnswerKind = 'fraction' | 'total' | 'price' | 'sample' | 'none';

export interface DemoAnswer {
  answer: string;
  method: string;
  reasoning: string;
  coreAbility: string;
  kind: DemoAnswerKind;
  mathAnswer?: string;
  /** Repo the matched sample came from, shown as "Answer from: ...". */
  source?: string;
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function words(value: string): string[] {
  return normalise(value)
    .split(/[^a-z0-9/]+/)
    .filter((word) => word.length > 1);
}

function bestSample(question: string, samples: QAPair[]): { pair: QAPair; score: number } | null {
  let best: QAPair | null = null;
  let bestScore = 0;
  const questionWords = words(question);
  for (const pair of samples) {
    const haystack = normalise(`${pair.question} ${pair.answer}`);
    let score = 0;
    for (const word of questionWords) {
      if (haystack.includes(word)) score += 1;
    }
    if (question.length >= 8 && normalise(pair.question).includes(normalise(question).slice(0, 24))) {
      score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      best = pair;
    }
  }
  return best ? { pair: best, score: bestScore } : null;
}

function methodFromSamples(
  samples: QAPair[],
  pattern: RegExp,
  fallback: { coreAbility: string; method: string },
): { coreAbility: string; method: string } {
  const hit = samples.find(
    (pair) => pattern.test(pair.method || '') || pattern.test(pair.coreAbility || ''),
  );
  if (hit && hit.method) {
    return { coreAbility: hit.coreAbility || fallback.coreAbility, method: hit.method };
  }
  return fallback;
}

const SHOP_TOTAL_FALLBACK = {
  coreAbility: 'Shop-Calculate Total: Calculate the order total',
  method:
    'FISHING METHOD: Step 1: Base price from menu. Step 2: Topping price x count. Step 3: Delivery fee. Step 4: Add all: Base + Topping*count + Delivery = Total. Show breakdown.',
};

const SHOP_PRICE_FALLBACK = {
  coreAbility: 'Shop-Recall Price: Look up the exact price',
  method:
    'FISHING METHOD: Step 1: Find the exact item in the menu knowledge. Step 2: Read the price next to it. Step 3: If it says each, multiply by the quantity asked. Step 4: State the price and the fact you used.',
};

const TUTOR_FRACTION_FALLBACK = {
  coreAbility: 'Tutor-Fractions: Add fractions with different denominators',
  method:
    'FISHING METHOD: Step 1: Find common denominator (LCM). Step 2: Convert both fractions. Step 3: Add numerators. Step 4: Keep denominator, simplify if possible.',
};

/**
 * Demo-only answer engine for the generated bot app.
 *
 * Order of execution:
 * 1. fraction method (LCM -> convert -> add -> simplify)
 * 2. order-total method (Base + Topping*count + Delivery)
 * 3. single-price lookup
 * 4. nearest sample answer, clearly labelled as a sample
 */
export function demoAnswer(
  question: string,
  samples: QAPair[],
  knowledgeText = '',
): DemoAnswer {
  const cleanQuestion = (question || '').trim();
  const fraction = solveFraction(cleanQuestion);
  if (fraction) {
    const picked = methodFromSamples(
      samples,
      /fraction|denominator|numerator/i,
      TUTOR_FRACTION_FALLBACK,
    );
    return {
      answer: fractionBreakdown(fraction).join('\n'),
      method: picked.method,
      coreAbility: picked.coreAbility,
      reasoning: `Applied the fraction method to ${fraction.numerator1}/${fraction.denominator1} ${fraction.operator} ${fraction.numerator2}/${fraction.denominator2}.`,
      kind: 'fraction',
      mathAnswer: `${fraction.simplifiedNumerator}/${fraction.simplifiedDenominator}`,
    };
  }

  const order = calculateOrder(cleanQuestion, knowledgeText);
  if (order) {
    const picked = methodFromSamples(
      samples,
      /total|order|base.*topping/i,
      SHOP_TOTAL_FALLBACK,
    );
    return {
      answer: orderBreakdown(order).join('\n'),
      method: picked.method,
      coreAbility: picked.coreAbility,
      reasoning: `Applied the order-total method to ${order.baseName} + ${order.toppingCount} x ${order.toppingName} + delivery.`,
      kind: 'total',
      mathAnswer: formatMoney(order.total),
    };
  }

  const price = findPriceItem(cleanQuestion, knowledgeText);
  if (price) {
    const picked = methodFromSamples(
      samples,
      /price|menu|look up|find the exact/i,
      SHOP_PRICE_FALLBACK,
    );
    return {
      answer: [
        `Step 1: Find the exact item in the menu knowledge: ${price.name}.`,
        `Step 2: Read the price next to it: ${formatMoney(price.price)}${price.each ? ' each' : ''}.`,
        'Step 3: No quantity was requested, so no multiplication is needed.',
        `Answer: ${formatMoney(price.price)}${price.each ? ' each' : ''}`,
      ].join('\n'),
      method: picked.method,
      coreAbility: picked.coreAbility,
      reasoning: `Applied the price lookup method to ${price.name}.`,
      kind: 'price',
      mathAnswer: formatMoney(price.price),
    };
  }

  const best = bestSample(cleanQuestion, samples);
  if (best && best.score > 0) {
    return {
      answer: `${DEMO_FALLBACK_LABEL}\n\n${best.pair.answer}`,
      method: best.pair.method || SHOP_TOTAL_FALLBACK.method,
      coreAbility: best.pair.coreAbility || SHOP_TOTAL_FALLBACK.coreAbility,
      reasoning:
        'This question is outside the demo calculator, so the bot returned the closest sample answer instead of pretending to calculate.',
      kind: 'sample',
      ...(best.pair.source ? { source: best.pair.source } : {}),
    };
  }

  return {
    answer: `${DEMO_FALLBACK_LABEL}\n\nThe demo calculator only handles order totals and fraction addition. Add knowledge or use a real trained model for everything else.`,
    method: SHOP_TOTAL_FALLBACK.method,
    coreAbility: 'Demo fallback',
    reasoning: 'No matching sample and no supported calculation.',
    kind: 'none',
  };
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildBotAppHtml(payload: BotAppPayload): string {
  const name = payload.persona.persona_name;
  const job = payload.input.job || 'Replace a redundant job';
  const times = payload.input.timesPerDay || 0;
  const mins = payload.input.minsPerTask || 0;
  const hrs = ((times * mins * 7) / 60).toFixed(1);
  const samples = [...(payload.samples || []), ...(payload.extraPairs || [])].slice(0, 60);
  const knowledge = [payload.knowledgeText, payload.input.idea, payload.input.job]
    .filter(Boolean)
    .join('\n')
    .slice(0, 8000);

  const tasks = samples.slice(0, 3).map((pair, index) => ({
    label:
      pair.question.length > 62 ? `${pair.question.slice(0, 62)}…` : pair.question,
    q: pair.question,
    a: pair.answer,
    method: pair.method || '',
    coreAbility: pair.coreAbility || '',
    index,
  }));
  const fallbackTasks = [
    'Calculate an order total',
    'Answer a common price question',
    'Give the standard answer',
  ];
  while (tasks.length < 3) {
    const label = fallbackTasks[tasks.length];
    tasks.push({
      label,
      q: label,
      a: `I am ${name}. ${label} based on my training.`,
      method: SHOP_TOTAL_FALLBACK.method,
      coreAbility: 'Handle this job precisely',
      index: tasks.length,
    });
  }

  const methodCards: { coreAbility: string; method: string }[] = [];
  const seenMethods = new Set<string>();
  for (const pair of samples) {
    const method = (pair.method || '').trim();
    const key = method.toLowerCase().slice(0, 100);
    if (method && !seenMethods.has(key)) {
      seenMethods.add(key);
      methodCards.push({
        coreAbility: pair.coreAbility || 'Core ability',
        method,
      });
    }
  }

  const data = JSON.stringify({
    name,
    job,
    hrs,
    times,
    mins,
    system: payload.persona.system_prompt,
    knowledge,
    samples,
    tasks,
    methodCards,
    demoCalcLabel: DEMO_CALC_LABEL,
    demoFallbackLabel: DEMO_FALLBACK_LABEL,
  }).replace(/</g, '\\u003c');

  return String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(name)} - Bot App</title>
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#fafafa;color:#111}
  .wrap{max-width:900px;margin:0 auto;padding:24px}
  .card{background:#fff;border:1px solid #e5e5e5;border-radius:14px;padding:20px;margin-bottom:16px}
  h1{margin:0 0 6px;font-size:28px} h2{margin:0 0 10px;font-size:18px}
  .muted{color:#555;font-size:14px}
  .demoLabel{margin-top:12px;background:#fff7e6;border:1px solid #f0d9a8;color:#6b4b00;border-radius:10px;padding:10px 12px;font-size:13px}
  .pill{display:inline-block;background:#f2f2f2;border-radius:999px;padding:6px 10px;font-size:12px;margin:4px 6px 0 0}
  .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  button{border:1px solid #ddd;background:#fff;border-radius:10px;padding:10px 14px;cursor:pointer;font-size:14px}
  button.primary{background:#111;color:#fff;border-color:#111}
  button.big{padding:16px 18px;font-size:15px;font-weight:600;min-width:220px;text-align:left}
  .hidden{display:none}
  .chat{height:320px;overflow:auto;border:1px solid #eee;border-radius:10px;padding:12px;background:#fcfcfc;margin-bottom:10px}
  .msg{margin:8px 0;padding:10px 12px;border-radius:10px;max-width:88%}
  .me{background:#111;color:#fff;margin-left:auto}
  .bot{background:#f1f1f1;white-space:pre-wrap}
  input[type=text]{flex:1;padding:12px;border:1px solid #ddd;border-radius:10px;font-size:14px}
  .answer{white-space:pre-wrap;background:#f7f7f7;border:1px solid #eee;border-radius:10px;padding:14px;margin-top:12px}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>${escHtml(name)}</h1>
    <div class="muted">ONE JOB: ${escHtml(job)} • LOCAL • PRECISE</div>
    <div class="muted" style="margin-top:4px">Saves ${escHtml(hrs)} hrs/week • On your computer • Offline</div>
    <div class="demoLabel" id="demoCalcLabel"></div>
    <div style="margin-top:10px">
      <span class="pill">Local bot app</span><span class="pill">Offline</span><span class="pill">Yours forever</span>
    </div>
  </div>

  <div class="card">
    <div class="row" style="margin-bottom:14px">
      <button id="tabChat" class="primary" onclick="showMode('chat')">Chat Mode</button>
      <button id="tabJob" onclick="showMode('job')">Do My Job Mode</button>
      <button id="tabMethod" onclick="showMode('method')">Fishing Methods</button>
      <button id="toggleMethod" onclick="toggleMethod()">Show Method: ON</button>
    </div>

    <div id="chatMode">
      <h2>Chat with ${escHtml(name)}</h2>
      <div class="muted" style="margin-bottom:10px">Ask a question. The demo calculator executes the method when the question is a total or a fraction.</div>
      <div id="chat" class="chat"></div>
      <div class="row">
        <input id="msg" type="text" placeholder="Type a message..." onkeydown="if(event.key==='Enter') send()"/>
        <button class="primary" onclick="send()">Send</button>
      </div>
    </div>

    <div id="jobMode" class="hidden">
      <h2>Do My Job Mode</h2>
      <div class="muted" style="margin-bottom:12px">Click a repeatable task. The bot runs the method, then shows the answer.</div>
      <div class="row" id="taskButtons"></div>
      <div id="jobMethod" class="answer hidden" style="background:#eef7ff;border-color:#d6e8ff"></div>
      <div id="jobAnswer" class="answer hidden"></div>
      <div style="margin-top:10px"><button id="copyBtn" class="hidden" onclick="copyAnswer()">Copy answer</button></div>
    </div>

    <div id="methodMode" class="hidden">
      <h2>Fishing Method Cards</h2>
      <div class="muted" style="margin-bottom:12px">This bot learned reusable methods. Prices and names can change; the method stays the same.</div>
      <div id="methodCards"></div>
    </div>
  </div>

  <div class="card">
    <h2>How to use</h2>
    <div class="muted">This is your local bot app. Open this file anytime. For the full trained model, use the ZIP's README + Colab notebook to train and run with Ollama.</div>
    <div class="muted" style="margin-top:10px;font-weight:600">One Local AI. One Job. Precisely. No monthly subscription fee.</div>
  </div>
</div>
<script>
const DATA = ${data};
let showMethod = true;

function toggleMethod(){
  showMethod = !showMethod;
  document.getElementById('toggleMethod').textContent = 'Show Method: ' + (showMethod ? 'ON' : 'OFF');
  renderMethodCards();
}

function showMode(mode){
  document.getElementById('chatMode').classList.toggle('hidden', mode !== 'chat');
  document.getElementById('jobMode').classList.toggle('hidden', mode !== 'job');
  document.getElementById('methodMode').classList.toggle('hidden', mode !== 'method');
  document.getElementById('tabChat').className = mode === 'chat' ? 'primary' : '';
  document.getElementById('tabJob').className = mode === 'job' ? 'primary' : '';
  document.getElementById('tabMethod').className = mode === 'method' ? 'primary' : '';
}

function addMsg(text, who, method, source){
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + who;
  if (who === 'bot' && source) {
    const src = document.createElement('div');
    src.style.fontSize = '12px';
    src.style.marginBottom = '6px';
    src.style.fontWeight = '600';
    src.textContent = 'Answer from: ' + source;
    wrap.appendChild(src);
  }
  if (who === 'bot' && showMethod && method) {
    const m = document.createElement('div');
    m.style.fontSize = '12px';
    m.style.marginBottom = '8px';
    m.style.opacity = '0.85';
    m.textContent = 'Method: ' + method;
    wrap.appendChild(m);
  }
  const t = document.createElement('div');
  t.textContent = text;
  wrap.appendChild(t);
  const chat = document.getElementById('chat');
  chat.appendChild(wrap);
  chat.scrollTop = chat.scrollHeight;
}

function money(value){ return Number.isInteger(value) ? '$' + value : '$' + value.toFixed(2); }
function num(value){ return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4))); }

function gcd(a, b){
  let x = Math.abs(a), y = Math.abs(b);
  while (y !== 0) { const next = x % y; x = y; y = next; }
  return x || 1;
}

function solveFraction(text){
  const match = text.match(/(\d+)\s*\/\s*(\d+)\s*([+\-])\s*(\d+)\s*\/\s*(\d+)/);
  if (!match) return null;
  const n1 = Number(match[1]), d1 = Number(match[2]), op = match[3], n2 = Number(match[4]), d2 = Number(match[5]);
  if (!d1 || !d2) return null;
  const lcm = Math.abs(d1 * d2) / gcd(d1, d2);
  const c1 = n1 * (lcm / d1), c2 = n2 * (lcm / d2);
  const raw = op === '+' ? c1 + c2 : c1 - c2;
  const divisor = gcd(raw, lcm);
  return { n1:n1, d1:d1, n2:n2, d2:d2, op:op, lcm:lcm, c1:c1, c2:c2, raw:raw, sn:raw/divisor, sd:lcm/divisor };
}

function fractionAnswer(f){
  const sign = f.op;
  const simplified = f.sn + '/' + f.sd;
  const already = f.sn === f.raw && f.sd === f.lcm;
  return [
    'Step 1: Find common denominator (LCM ' + num(f.lcm) + ') of ' + f.d1 + ' and ' + f.d2 + '.',
    'Step 2: Convert both fractions: ' + f.n1 + '/' + f.d1 + ' = ' + num(f.c1) + '/' + num(f.lcm) + ' and ' + f.n2 + '/' + f.d2 + ' = ' + num(f.c2) + '/' + num(f.lcm) + '.',
    'Step 3: ' + (sign === '+' ? 'Add' : 'Subtract') + ' numerators: ' + num(f.c1) + ' ' + sign + ' ' + num(f.c2) + ' = ' + num(f.raw) + '. So ' + num(f.c1) + '/' + num(f.lcm) + ' ' + sign + ' ' + num(f.c2) + '/' + num(f.lcm) + ' = ' + num(f.raw) + '/' + num(f.lcm) + '.',
    'Step 4: Keep denominator ' + num(f.lcm) + ': ' + (already ? num(f.raw) + '/' + num(f.lcm) + ' is already simplified.' : num(f.raw) + '/' + num(f.lcm) + ' simplifies to ' + simplified + '.'),
    'Answer: ' + simplified
  ].join('\n');
}

function priceItems(text){
  const items = [];
  const re = /([A-Za-z][A-Za-z0-9 &'\/()\-]{1,48}?)[\s:=\-–—]*(?:\+)?\s*\$\s*(\d+(?:\.\d+)?)([^\n.]*)/gi;
  let match;
  while ((match = re.exec(text))) {
    const name = match[1].replace(/[\s:=\-–—+]+$/g, '').replace(/^(?:menu|price|cost|and|with|plus|for|item|items)\s+/i, '').replace(/\s+(?:price|cost)$/i, '').trim();
    const price = Number(match[2]);
    if (!name || !isFinite(price)) continue;
    items.push({ name:name, price:price, each: /each|\/\s*(?:cup|item|topping|order|piece)/i.test(match[3] || '') });
  }
  return items;
}

function wordsOf(text){ return text.toLowerCase().replace(/[^a-z0-9\/ ]+/g, ' ').split(/\s+/).filter(function(w){ return w.length > 2; }); }
function scoreName(name, question){
  const q = question.toLowerCase();
  return wordsOf(name).reduce(function(total, word){ return total + (q.indexOf(word) >= 0 ? 1 : 0); }, 0);
}
function isDelivery(item){ return /(deliver|shipping|fee)/i.test(item.name); }
function isTopping(item){ return /(pearl|boba|topping|extra|add[\s-]?on)/i.test(item.name); }
function isBaseLike(item){ return /(bubble|tea|base|main|drink|coffee|latte|milk|smoothie|juice)/i.test(item.name); }

function toppingCount(text){
  let match = text.match(/(\d+)\s*(?:x\s*)?(?:pearls?|boba|toppings?|extras?|add[\s-]?ons?)/i);
  if (!match) match = text.match(/(?:pearls?|boba|toppings?|extras?|add[\s-]?ons?)\s*(?:x|×)?\s*(\d+)/i);
  return match ? Number(match[1]) : 0;
}

function inlinePrice(text, wordPattern){
  const match = text.match(new RegExp('(?:' + wordPattern + ')[^$\\d]{0,24}\\$\\s*(\\d+(?:\\.\\d+)?)', 'i'));
  return match ? Number(match[1]) : null;
}

function solveOrder(text, knowledge){
  const items = priceItems(knowledge || '');
  const count = toppingCount(text);
  const mentionsDelivery = /(deliver|shipping)/i.test(text);
  const asksTotal = count > 0 || mentionsDelivery || /(total|order|plus)/i.test(text);
  if (!asksTotal) return null;
  const baseCandidates = items.filter(function(item){ return !isDelivery(item); }).map(function(item, index){ return { item:item, index:index, score:scoreName(item.name, text) }; }).sort(function(a, b){
    if (b.score !== a.score) return b.score - a.score;
    const basePriority = Number(isBaseLike(b.item)) - Number(isBaseLike(a.item));
    if (basePriority !== 0) return basePriority;
    return a.index - b.index;
  });
  let base = baseCandidates.length ? baseCandidates[0].item : null;
  if (baseCandidates.length && baseCandidates[0].score === 0) base = items.filter(function(item){ return !isDelivery(item); }).find(isBaseLike) || items.filter(function(item){ return !isDelivery(item); })[0] || null;
  if (!base) return null;
  const topping = items.find(isTopping) || items.filter(function(item){ return !isDelivery(item) && item !== base; })[0] || null;
  if (count > 0 && !topping) return null;
  const deliveryItem = items.find(isDelivery) || null;
  const delivery = mentionsDelivery ? (inlinePrice(text, 'deliver|delivery|shipping') !== null ? inlinePrice(text, 'deliver|delivery|shipping') : (deliveryItem ? deliveryItem.price : 0)) : 0;
  return { base:base, topping:topping || { name:'Topping', price:0 }, count:count, delivery:delivery, total:base.price + (topping ? topping.price : 0) * count + delivery };
}

function orderAnswer(order){
  const formula = money(order.base.price) + ' + ' + money(order.topping.price) + '*' + order.count + ' + ' + money(order.delivery) + ' = ' + money(order.total);
  return [
    'Step 1: Base price from menu: ' + order.base.name + ' ' + money(order.base.price) + '.',
    'Step 2: Topping price: ' + order.topping.name + ' ' + money(order.topping.price) + ' x ' + order.count + ' = ' + money(order.topping.price * order.count) + '.',
    'Step 3: Delivery fee: ' + money(order.delivery) + '.',
    'Step 4: Add all: ' + formula + '.',
    'Answer: ' + money(order.total)
  ].join('\n');
}

function findPrice(text, knowledge){
  const items = priceItems(knowledge || '');
  if (!items.length) return null;
  const ranked = items.map(function(item, index){ return { item:item, index:index, score:scoreName(item.name, text) }; }).filter(function(entry){ return entry.score > 0; }).sort(function(a, b){ return b.score - a.score || a.index - b.index; });
  if (ranked.length) return ranked[0].item;
  return items.length === 1 ? items[0] : null;
}

function pickMethod(pattern, fallback){
  for (const pair of DATA.samples) {
    if (pair.method && (pattern.test(pair.method) || pattern.test(pair.coreAbility || ''))) {
      return { method: pair.method, coreAbility: pair.coreAbility || fallback.coreAbility };
    }
  }
  return fallback;
}

function findAnswer(text){
  const fraction = solveFraction(text);
  if (fraction) {
    const picked = pickMethod(/fraction|denominator|numerator/i, { method:'FISHING METHOD: Step 1: Find common denominator (LCM). Step 2: Convert both fractions. Step 3: Add numerators. Step 4: Keep denominator, simplify if possible.', coreAbility:'Tutor-Fractions: Add fractions with different denominators' });
    return { answer: fractionAnswer(fraction), method:picked.method, coreAbility:picked.coreAbility };
  }
  const order = solveOrder(text, DATA.knowledge);
  if (order) {
    const picked = pickMethod(/total|order|base.*topping/i, { method:'FISHING METHOD: Step 1: Base price from menu. Step 2: Topping price x count. Step 3: Delivery fee. Step 4: Add all: Base + Topping*count + Delivery = Total. Show breakdown.', coreAbility:'Shop-Calculate Total: Calculate the order total' });
    return { answer: orderAnswer(order), method:picked.method, coreAbility:picked.coreAbility };
  }
  const price = findPrice(text, DATA.knowledge);
  if (price) {
    const picked = pickMethod(/price|menu|look up|find the exact/i, { method:'FISHING METHOD: Step 1: Find the exact item in the menu knowledge. Step 2: Read the price next to it. Step 3: If it says each, multiply by quantity. Step 4: State the price and the fact you used.', coreAbility:'Shop-Recall Price: Look up the exact price' });
    return { answer:'Step 1: Find the exact item in the menu knowledge: ' + price.name + '.\nStep 2: Read the price next to it: ' + money(price.price) + (price.each ? ' each' : '') + '.\nStep 3: No quantity was requested, so no multiplication is needed.\nAnswer: ' + money(price.price) + (price.each ? ' each' : ''), method:picked.method, coreAbility:picked.coreAbility };
  }
  let best = null, bestScore = 0;
  const questionWords = wordsOf(text);
  for (const pair of DATA.samples) {
    const haystack = (pair.question + ' ' + pair.answer).toLowerCase();
    let score = 0;
    for (const word of questionWords) if (haystack.indexOf(word) >= 0) score += 1;
    if (text.length >= 8 && pair.question.toLowerCase().indexOf(text.toLowerCase().slice(0, 24)) >= 0) score += 3;
    if (score > bestScore) { bestScore = score; best = pair; }
  }
  if (best && bestScore > 0) {
    return { answer: DATA.demoFallbackLabel + '\n\n' + best.answer, method:best.method || '', coreAbility:best.coreAbility || 'Sample answer', source:best.source || '' };
  }
  return { answer: DATA.demoFallbackLabel + '\n\nThe demo calculator only handles order totals and fraction addition. Add knowledge or use a real trained model for everything else.', method:'', coreAbility:'Demo fallback' };
}

function send(){
  const inp = document.getElementById('msg');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  addMsg(text, 'me');
  setTimeout(function(){ const result = findAnswer(text); addMsg(result.answer, 'bot', result.method, result.source); }, 150);
}

function renderTasks(){
  const wrap = document.getElementById('taskButtons');
  wrap.innerHTML = '';
  DATA.tasks.forEach(function(task){
    const button = document.createElement('button');
    button.className = 'big';
    button.textContent = task.label;
    button.onclick = function(){
      const result = findAnswer(task.q);
      const answer = document.getElementById('jobAnswer');
      answer.classList.remove('hidden');
      answer.textContent = result.answer + (result.source ? '\n\nAnswer from: ' + result.source : '');
      const method = document.getElementById('jobMethod');
      if (showMethod && result.method) {
        method.classList.remove('hidden');
        method.textContent = 'Method: ' + result.method;
      } else {
        method.classList.add('hidden');
        method.textContent = '';
      }
      document.getElementById('copyBtn').classList.remove('hidden');
      window._lastAnswer = result.answer + (result.source ? '\n\nAnswer from: ' + result.source : '');
    };
    wrap.appendChild(button);
  });
}

function renderMethodCards(){
  const wrap = document.getElementById('methodCards');
  const cards = DATA.methodCards && DATA.methodCards.length ? DATA.methodCards : [];
  wrap.innerHTML = '<div class="muted" style="margin-bottom:10px">This bot learned ' + cards.length + ' fishing method' + (cards.length === 1 ? '' : 's') + ':</div>' +
    cards.map(function(card, index){
      return '<div class="answer" style="margin-top:8px"><strong>' + (index + 1) + '. ' + (card.coreAbility || 'Core ability') + '</strong><div style="margin-top:6px" class="muted">' + card.method + '</div></div>';
    }).join('');
}

function copyAnswer(){
  navigator.clipboard.writeText(window._lastAnswer || '');
  const button = document.getElementById('copyBtn');
  button.textContent = 'Copied!';
  setTimeout(function(){ button.textContent = 'Copy answer'; }, 1200);
}

document.getElementById('demoCalcLabel').textContent = DATA.demoCalcLabel;
addMsg("Hi. I'm " + DATA.name + ". Tell me what you need and I'll do this job: " + DATA.job + '.', 'bot');
renderTasks();
renderMethodCards();
</script>
</body>
</html>`;
}
