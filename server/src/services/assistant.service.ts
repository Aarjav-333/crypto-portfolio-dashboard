import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { config, TRACKED_COINS, type TrackedCoin } from '../config/env.js';
import { alertsRepo } from '../repositories/alerts.repo.js';
import { AppError } from '../utils/errors.js';
import { createAlert } from './alerts.service.js';
import { getValuation, recordTrade } from './portfolio.service.js';
import { priceAggregator } from './priceAggregator.service.js';
import { getTargetPresets, simulateRebalance } from './rebalance.service.js';

export const chatRequestSchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty').max(500),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .max(10)
    .optional(),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export type Intent =
  | 'create_alert' | 'record_trade' | 'list_alerts' | 'rebalance' | 'net_worth'
  | 'performance' | 'allocation' | 'price' | 'market' | 'help';

export interface ChatResponse {
  reply: string;
  intent: Intent;
  engine: 'rules' | 'claude';
  /** Set when the message changed state, so the UI can refresh the right panels. */
  action?: { type: 'alert_created' | 'trade_recorded'; data: unknown };
  suggestions: string[];
}

const SUGGESTIONS = [
  "What's my net worth?",
  'Which coin is my best performer?',
  'Alert me if BTC drops below 90k',
  'Should I rebalance?',
  'Buy 0.5 SOL',
  'How is ETH doing?',
];

const usd = (n: number) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) < 1 ? 6 : 2 })}`;
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

// ---------- Natural-language parsing (deterministic, server-side) ----------

export function detectCoin(text: string): TrackedCoin | undefined {
  const lower = text.toLowerCase();
  return TRACKED_COINS.find((c) =>
    [c.symbol, c.name, c.id].some((alias) => new RegExp(`(^|[^a-z0-9])${alias.toLowerCase()}([^a-z0-9]|$)`).test(lower)),
  );
}

/** Parses "90k", "$1.2m", "90,000", "0.45" → number. */
export function parseAmount(raw: string, suffix?: string): number {
  const base = Number(raw.replace(/[,$\s]/g, ''));
  const mult = suffix?.toLowerCase() === 'k' ? 1e3 : suffix?.toLowerCase() === 'm' ? 1e6 : 1;
  return base * mult;
}

const ALERT_WORDS = /\b(alert|notify|remind|ping|warn|tell me|let me know)\b/i;

/** A price number; rejects quantities that are not prices: "5%", "7 days", "24h", "2 weeks". */
// `(?!\d|[.,]\d)` stops backtracking into a partial number ("1.5%" must not match as "1").
const PRICE_NUM = String.raw`\$?\s*(\d[\d,]*(?:\.\d+)?)(?!\d|[.,]\d)\s*([km])?\b(?!\s*(?:%|percent|days?\b|d\b|hours?\b|hrs?\b|h\b|weeks?\b|w\b|months?\b|mins?\b|minutes?\b|times\b|x\b))`;
const ABOVE = String.raw`above|over|exceeds?|surpass(?:es)?|tops?|higher than|more than|greater than|>|(?:rises?|climbs?|goes up|jumps?|pumps?) (?:to|past)`;
const BELOW = String.raw`below|under|beneath|lower than|less than|<|(?:drops?|falls?|dips?|sinks?|goes down|crash(?:es)?|dumps?) (?:to|past)`;
const NEUTRAL = String.raw`hits?|reach(?:es)?|cross(?:es)?|touch(?:es)?|at`;
/** The direction word must sit directly in front of the price ("below 40k"), so stray words elsewhere don't flip it. */
const PRICE_PHRASE = new RegExp(String.raw`(?:^|[^a-z])(${ABOVE}|${BELOW}|${NEUTRAL})\s*(?:of\s+)?${PRICE_NUM}`, 'i');
const ABOVE_RE = new RegExp(String.raw`^(?:${ABOVE})$`, 'i');
const BELOW_RE = new RegExp(String.raw`^(?:${BELOW})$`, 'i');
const DOLLAR_PRICE = /\$\s*(\d[\d,]*(?:\.\d+)?)(?!\d|[.,]\d)\s*([km])?\b/i;

const TRADE_RE = /\b(buy|bought|add|added|purchase|purchased|sell|sold)\s+(\d[\d,]*(?:\.\d+)?)([km])?\s*([a-z][a-z0-9-]*)(?:.*?(\bat\b|@|\bfor\b)\s*\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([km])?\b)?/i;
/** Questions and hypotheticals must never record a trade ("Should I buy 2 ETH?", "If I sold 1 BTC..."). */
const HYPOTHETICAL = /^\s*(should|would|could|can|do|does|did|is|are|what|how|why|when|if|suppose|imagine)\b|\?\s*$/i;

export function parseAlert(text: string): { coin: TrackedCoin; direction: 'above' | 'below' | null; targetPrice: number } | null {
  if (!ALERT_WORDS.test(text)) return null;
  const coin = detectCoin(text);
  if (!coin) return null;

  let direction: 'above' | 'below' | null = null;
  let raw: string;
  let suffix: string | undefined;
  const phrase = text.match(PRICE_PHRASE);
  if (phrase) {
    const word = phrase[1].trim();
    direction = ABOVE_RE.test(word) ? 'above' : BELOW_RE.test(word) ? 'below' : null; // neutral ("hits") → inferred later
    [raw, suffix] = [phrase[2], phrase[3]];
  } else {
    const dollar = text.match(DOLLAR_PRICE); // explicit "$50k" with no direction word
    if (!dollar) return null;
    [raw, suffix] = [dollar[1], dollar[2]];
  }
  const targetPrice = parseAmount(raw, suffix);
  return targetPrice > 0 ? { coin, direction, targetPrice } : null;
}

export function parseTrade(text: string) {
  if (HYPOTHETICAL.test(text)) return null;
  const m = text.match(TRADE_RE);
  if (!m) return null;
  // The word right after the quantity must itself be a coin: "buy 500 usd of sol" is not 500 SOL.
  const coin = detectCoin(m[4]);
  if (!coin) return null;
  const quantity = parseAmount(m[2], m[3]);
  const amount = m[6] ? parseAmount(m[6], m[7]) : undefined;
  return {
    side: /^(sell|sold)$/i.test(m[1]) ? ('sell' as const) : ('buy' as const),
    quantity,
    coin,
    // "at/@ X" is a per-unit price; "for X" is the total paid.
    priceUsd: amount === undefined ? undefined : m[5].toLowerCase() === 'for' ? amount / quantity : amount,
  };
}

export function classify(text: string): Intent {
  const t = text.toLowerCase();
  if (parseAlert(text)) return 'create_alert';
  if (parseTrade(text)) return 'record_trade';
  if (/\balerts?\b/.test(t)) return 'list_alerts';
  if (/rebalanc|target alloc|drift/.test(t)) return 'rebalance';
  if (/net ?worth|portfolio (value|worth)|total value|how much .*(worth|have|own)|balance/.test(t)) return 'net_worth';
  if (/best|top performer|winner|worst|loser|losing|perform|p&l|pnl|profit/.test(t)) return 'performance';
  if (/allocation|breakdown|diversif|exposure|concentrat|split|weights?/.test(t)) return 'allocation';
  if (detectCoin(text)) return 'price';
  if (/market|movers?|trending|today|pump|dump/.test(t)) return 'market';
  return 'help';
}

// ---------- Deterministic answers grounded in live server data ----------

async function answerWithRules(userId: number, message: string, intent: Intent): Promise<Omit<ChatResponse, 'engine' | 'suggestions'>> {
  switch (intent) {
    case 'create_alert': {
      const parsed = parseAlert(message)!;
      const live = priceAggregator.getQuote(parsed.coin.id)?.priceUsd;
      const direction = parsed.direction ?? (live != null && parsed.targetPrice < live ? 'below' : 'above');
      const result = await createAlert(userId, { asset: parsed.coin.id, direction, targetPrice: parsed.targetPrice, sourceText: message });
      const reply = result.triggeredImmediately
        ? `🔔 ${parsed.coin.symbol} is already ${direction} ${usd(parsed.targetPrice)} (live ${usd(live!)}), so the alert fired immediately.`
        : `✅ Alert set: I'll notify you when ${parsed.coin.symbol} goes ${direction} ${usd(parsed.targetPrice)}${live ? ` (live: ${usd(live)})` : ''}. It's checked on every 60-second price poll.`;
      return { reply, intent, action: { type: 'alert_created', data: result.alert } };
    }
    case 'record_trade': {
      const t = parseTrade(message)!;
      const trade = await recordTrade(userId, t.coin.id, { side: t.side, quantity: t.quantity, priceUsd: t.priceUsd });
      return {
        reply: `✅ Recorded: ${t.side === 'buy' ? 'bought' : 'sold'} ${t.quantity} ${t.coin.symbol} at ${usd(trade.priceUsd)}. You now hold ${trade.newQuantity} ${t.coin.symbol} (avg cost ${usd(trade.newAvgBuyPrice)}).`,
        intent,
        action: { type: 'trade_recorded', data: trade },
      };
    }
    case 'list_alerts': {
      const alerts = (await alertsRepo.findByUser(userId)).filter((a) => a.status !== 'dismissed');
      if (!alerts.length) return { reply: 'You have no alerts yet. Try "Alert me if ETH goes above 4000".', intent };
      const lines = alerts.map((a) => `• ${a.symbol} ${a.direction} ${usd(a.targetPrice)}: ${a.status}${a.triggeredPrice ? ` @ ${usd(a.triggeredPrice)}` : ''}`);
      return { reply: `Your alerts:\n${lines.join('\n')}`, intent };
    }
    case 'rebalance': {
      const presets = await getTargetPresets(userId);
      const useSaved = presets.hasSavedTargets;
      const targets = presets.assets.map((a) => ({ assetId: a.assetId, targetPct: useSaved ? a.savedPct! : a.equalWeightPct }));
      const sim = await simulateRebalance(userId, { targets });
      const trades = sim.rows.filter((r) => r.needsAction);
      if (!trades.length) return { reply: `Your portfolio is within the ±${sim.summary.toleranceBandPct}% band of your ${useSaved ? 'saved' : 'equal-weight'} targets. No trades needed.`, intent };
      const lines = trades.map((r) => `• ${r.action} ${r.tradeQty} ${r.symbol} (${usd(r.tradeValueUsd)}): ${r.actualPct}% → ${r.targetPct}%`);
      return {
        reply: `Against your ${useSaved ? 'saved' : 'equal-weight'} targets, ${trades.length} trade(s) are needed:\n${lines.join('\n')}\nEstimated fees ${usd(sim.summary.totalFeesUsd)}; max drift ${sim.summary.maxDriftBeforePct}% → ${sim.summary.maxDriftAfterPct}%. Open the Rebalance Simulator to tweak targets.`,
        intent,
      };
    }
    case 'net_worth': {
      const { totals } = await getValuation(userId);
      return {
        reply: `Your portfolio is worth ${usd(totals.netWorthUsd)} across ${totals.assetCount} assets. Total P&L ${usd(totals.pnlUsd)} (${pct(totals.pnlPct)}) on a cost basis of ${usd(totals.costBasisUsd)}. Last 24h: ${usd(totals.dayChangeUsd)} (${pct(totals.dayChangePct)}).`,
        intent,
      };
    }
    case 'performance': {
      const { positions } = await getValuation(userId);
      const sorted = positions.filter((p) => p.priced).sort((a, b) => b.pnlPct - a.pnlPct);
      const best = sorted[0];
      const worst = sorted.at(-1)!;
      if (!best) return { reply: 'You have no holdings yet.', intent };
      return {
        reply: `🏆 Best performer: ${best.symbol} at ${pct(best.pnlPct)} (${usd(best.pnlUsd)}).\n📉 Weakest: ${worst.symbol} at ${pct(worst.pnlPct)} (${usd(worst.pnlUsd)}).\nRanking: ${sorted.map((p) => `${p.symbol} ${pct(p.pnlPct)}`).join(', ')}`,
        intent,
      };
    }
    case 'allocation': {
      const { positions } = await getValuation(userId);
      const top = positions[0];
      const warn = top && top.allocationPct > 50 ? `\n⚠️ ${top.symbol} is ${top.allocationPct}% of your portfolio: that's a concentrated position.` : '';
      return { reply: `Allocation: ${positions.map((p) => `${p.symbol} ${p.allocationPct}%`).join(' · ')}${warn}`, intent };
    }
    case 'price': {
      const coin = detectCoin(message)!;
      const q = priceAggregator.getQuote(coin.id);
      if (!q) return { reply: `I don't have a live price for ${coin.symbol} yet.`, intent };
      const { positions } = await getValuation(userId);
      const pos = positions.find((p) => p.assetId === coin.id);
      const holding = pos ? ` You hold ${pos.quantity} ${coin.symbol} worth ${usd(pos.valueUsd)} (${pct(pos.pnlPct)} vs your cost).` : '';
      return { reply: `${coin.name} (${coin.symbol}) is ${usd(q.priceUsd)}, ${pct(q.change24hPct)} in 24h.${holding}`, intent };
    }
    case 'market': {
      const quotes = [...priceAggregator.getQuotes()].sort((a, b) => b.change24hPct - a.change24hPct);
      if (!quotes.length) return { reply: 'Market data is still loading.', intent };
      const up = quotes.filter((q) => q.change24hPct > 0).length;
      return {
        reply: `Market pulse (24h): ${up}/${quotes.length} tracked coins are up. Top gainer ${quotes[0].symbol} ${pct(quotes[0].change24hPct)}, biggest loser ${quotes.at(-1)!.symbol} ${pct(quotes.at(-1)!.change24hPct)}.`,
        intent,
      };
    }
    default:
      return {
        reply: 'I can answer questions about your portfolio and the market, and act on commands. Try: "What\'s my net worth?", "Best performer?", "Alert me if BTC drops below 90k", "Buy 0.5 SOL", or "Should I rebalance?"',
        intent: 'help',
      };
  }
}

// ---------- Optional LLM layer (used only when ANTHROPIC_API_KEY is configured) ----------

const SYSTEM_PROMPT = `You are the assistant inside a crypto portfolio dashboard. Answer the user's question using ONLY the JSON context provided with each message (live portfolio valuation, market quotes, alerts). Be concise (at most 120 words), use USD formatting, and never invent numbers that are not in the context. You do not give personalised financial advice; frame suggestions as observations. Plain text only, no markdown tables.`;

let anthropic: Anthropic | null = null;

async function answerWithClaude(userId: number, req: ChatRequest): Promise<string | null> {
  anthropic ??= new Anthropic();
  const valuation = await getValuation(userId);
  const context = {
    portfolio: valuation,
    market: priceAggregator.getQuotes().map((q) => ({ symbol: q.symbol, priceUsd: q.priceUsd, change24hPct: q.change24hPct })),
    alerts: await alertsRepo.findByUser(userId),
  };
  const params = {
    model: config.assistant.model,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system: SYSTEM_PROMPT,
    messages: [
      ...(req.history ?? []).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: `<context>${JSON.stringify(context)}</context>\n\n${req.message}` },
    ],
  };
  // Cast: newer request fields (fallbacks/output_config) may be ahead of the installed SDK typings.
  const response = await anthropic.beta.messages.create(params as any);
  if (response.stop_reason === 'refusal') return null;
  const text = response.content
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  return text || null;
}

/** Entry point for POST /api/chat. Actions are always executed by the deterministic engine. */
export async function handleChat(userId: number, input: ChatRequest): Promise<ChatResponse> {
  const req = chatRequestSchema.parse(input);
  const intent = classify(req.message);
  let base: Omit<ChatResponse, 'engine' | 'suggestions'>;
  try {
    base = await answerWithRules(userId, req.message, intent);
  } catch (err) {
    if (err instanceof AppError) return { reply: `⚠️ ${err.message}`, intent, engine: 'rules', suggestions: SUGGESTIONS };
    throw err;
  }

  const isAction = intent === 'create_alert' || intent === 'record_trade';
  if (config.assistant.llmEnabled && !isAction) {
    try {
      const llmReply = await answerWithClaude(userId, req);
      if (llmReply) return { ...base, reply: llmReply, engine: 'claude', suggestions: SUGGESTIONS };
    } catch (err) {
      if (err instanceof Anthropic.APIError) console.warn(`[assistant] Claude API ${err.status}: ${err.message}; using rule engine`);
      else console.warn(`[assistant] LLM failed: ${(err as Error).message}; using rule engine`);
    }
  }
  return { ...base, engine: 'rules', suggestions: SUGGESTIONS };
}

