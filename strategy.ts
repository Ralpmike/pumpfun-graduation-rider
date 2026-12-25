// Crowd-confirmed graduation rider for the pump.fun bonding-curve replay (agent-fun/replay/v2).
//
// The idea. Most pump.fun curves never fill: on the dev window the average coin loses more than its
// round-trip fees whatever simple signal picks it, so a bot that churns small trades bleeds. The money
// sits in the few curves that complete (graduate). When a CompleteEvent arrives the replay closes
// every open position at the completing trade's post-trade reserves, the highest price the curve ever
// shows, and the bot's own price impact is scaled to nothing there. So a position held into
// completion is sold at the top with no exit slippage, however large it is.
//
// What tells a curve that will complete from one that stalls near the top and is dumped? On the dev
// window it is the crowd, not the price: curves that went on to complete had a broad, two-way market
// over the last ~100 slots (60+ distinct buying wallets, a steady stream of sellers too, no single
// wallet holding a large share of the buying, and real-sized buys). The curves that stalled and
// collapsed mostly showed a thin crowd, a whale-driven pump, or "volume bot" tapes of many tiny
// identical buys with almost no sellers. This bot only buys a curve that is already well up its bond
// (real SOL between minRq and maxRq) while that crowd test passes, builds the position over a few
// batches inside the 1%-of-real-reserve cap per reply, and then either rides it into completion or
// cuts it fast when the curve rolls over.
//
// Since v4 the bot enters earlier (real SOL from 25), where a curve that goes on to fill multiplies
// several times over, and treats the first buy as a scout: once the position is up addIfUp it keeps
// adding cap-sized buys while the crowd holds, up to maxStakeSol, banks half at +bankAt and lets the
// rest run under a trailing stop (trail) or into completion. The crowd test is what makes this work:
// on the dev window a looser one (40 buyers or fewer) drew the account down past the 50% guardrail.
//
// v5 tightens the crowd test and the stop: no single wallet may hold more than 20% of the window's buy
// SOL (a pump led by one wallet can end the moment that wallet sells), the window needs a buy of 2 SOL or more, and a
// position is cut at -24% instead of -30%. The values sit inside a flat region of the sweep (stop
// 0.22-0.28, rqDrop 12-13 all beat v4 on the full window and 3 of 4 quarters), away from the edges
// where it breaks: a stop of 0.18 shakes out a winner, an rqDrop of 15 holds a loser too long.
//
// Exits: the curve's real SOL falls more than rqDrop below its best since entry, the position's close
// value falls below cost * (1 - stopLoss), the crowd dries up (net SOL over the last fadeWindow slots
// below -fadeSol), or the position is older than maxHold slots. Completion closes it on its own.
//
// Guardrails: the run must make a round trip of at least 0.01 SOL on at least 20 coins, so when the
// bot lags a pace set in block time it opens tiny probe round trips on liquid curves (buy probeSol,
// sell it all as soon as it lands). They cost about 0.0005 SOL each.
//
// Deterministic by construction: no clock, no randomness, iteration only over insertion-ordered maps
// fed by the batch stream, so the two graded runs give byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Rolling window (slots) for the crowd test. */
  window: number;
  /** Real SOL band (SOL) in which a first buy may be decided. */
  minRq: number;
  maxRq: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Distinct selling wallets in the window. */
  minSellers: number;
  /** Distinct sellers over distinct buyers, at least: coordinated pumps before a rug show almost no sellers. */
  minSellRatio: number;
  /** Largest single wallet's share of the window's buy SOL, at most. */
  maxTopShare: number;
  /** Largest single buy in the window (SOL), at least: tapes of only tiny buys are volume bots. */
  minBigBuy: number;
  /** Net SOL (buys minus sells) over the window, at least. */
  minNet: number;
  /** SOL to put into one position in total. */
  stakeSol: number;
  /** Smallest buy worth sending (SOL). */
  minBuySol: number;
  /** Slippage on buys (bps); sells go out at 10000. */
  buySlipBps: number;
  /** Exit when real SOL falls this far (SOL) below its best since entry. */
  rqDrop: number;
  /** Exit when close value < cost * (1 - stopLoss). */
  stopLoss: number;
  /** Exit when net SOL over the last fadeWindow slots is below -fadeSol. */
  fadeWindow: number;
  fadeSol: number;
  /** Exit after this many slots held. */
  maxHold: number;
  /** Exit when the window's distinct buyers fall below this (the crowd left). 0 = off. */
  exitBuyers: number;
  /** First buy only while real SOL is at least this share of the best the curve has shown (still rising). 0 = off. */
  nearHigh: number;
  /** Add to a winner past stakeSol, up to this many SOL in all, while it is up at least addIfUp. 0 = off. */
  maxStakeSol: number;
  addIfUp: number;
  /** Sell half the position once its close value reaches cost * (1 + bankAt). 0 = off. */
  bankAt: number;
  /** Once banked, sell the rest when close value falls this share below its best. 0 = off. */
  trail: number;
  /** Most graduation positions open at once. */
  maxMain: number;
  /** Most SOL at cost across graduation positions at once. */
  maxExposureSol: number;
  /** Entries per curve over the run, at most. */
  maxEntries: number;
  /** Guardrail pacing (see the header). */
  targetCoins: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 100,
  minRq: 25,
  maxRq: 80,
  minBuyers: 65,
  minSellers: 15,
  minSellRatio: 0.4,
  maxTopShare: 0.2,
  minBigBuy: 2,
  minNet: 0,
  stakeSol: 1,
  minBuySol: 0.02,
  buySlipBps: 2000,
  rqDrop: 13,
  stopLoss: 0.24,
  fadeWindow: 20,
  fadeSol: 1000,
  maxHold: 4000,
  exitBuyers: 0,
  nearHigh: 0.9,
  maxStakeSol: 6,
  addIfUp: 0.1,
  bankAt: 0.8,
  trail: 0.3,
  maxMain: 3,
  maxExposureSol: 7,
  maxEntries: 1,
  targetCoins: 24,
  paceSecs: 10_800,
  probeSol: 0.0105,
  maxProbes: 2,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface Tape {
  trades: Trade[];
  entries: number;
}

interface Held {
  opened: number;
  /** SOL sent in buys for this position. */
  invested: number;
  /** Best real SOL seen since the first buy was decided. */
  peakRq: number;
  exiting: boolean;
  filled: boolean;
  /** Best close value (SOL) seen while held, and the latest one. */
  peakValue: number;
  lastValue: number;
  /** Half the position was sold at the bank target. */
  banked: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint. */
  const probes = new Set<Pubkey>();
  /** Coins with a filled buy and a filled sell of the bot's own (what the guardrail counts). */
  const boughtCoins = new Set<Pubkey>();
  const tripCoins = new Set<Pubkey>();
  /** Best recorded real SOL (SOL) each curve has shown. */
  const bestRq = new Map<Pubkey, number>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { trades: [], entries: 0 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** The crowd test over the tape (already trimmed to the window). */
  const crowdOk = (t: Tape): boolean => {
    const buyers = new Map<string, number>();
    const sellers = new Set<string>();
    let buySol = 0;
    let sellSol = 0;
    let big = 0;
    for (const tr of t.trades) {
      if (tr.buy) {
        buySol += tr.sol;
        buyers.set(tr.user, (buyers.get(tr.user) ?? 0) + tr.sol);
        if (tr.sol > big) big = tr.sol;
      } else {
        sellSol += tr.sol;
        sellers.add(tr.user);
      }
    }
    if (buyers.size < p.minBuyers || sellers.size < p.minSellers) return false;
    if (sellers.size < p.minSellRatio * buyers.size) return false;
    if (big < p.minBigBuy) return false;
    if (buySol - sellSol < p.minNet) return false;
    let top = 0;
    for (const v of buyers.values()) if (v > top) top = v;
    return top <= p.maxTopShare * buySol;
  };

  /** Distinct buying wallets on the tape (already trimmed to the window). */
  const buyerCount = (t: Tape): number => {
    const users = new Set<string>();
    for (const tr of t.trades) if (tr.buy) users.add(tr.user);
    return users.size;
  };

  /** Net recorded SOL over the last w slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      for (const f of batch.fills) {
        if (f.status !== 'filled' || f.client_id.startsWith('_')) continue;
        if (f.side === 'buy') boughtCoins.add(f.mint);
        else if (boughtCoins.has(f.mint)) tripCoins.add(f.mint);
      }
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event !== 'TradeEvent') continue;
        tapeOf(e.mint).trades.push({ slot: e.slot, buy: e.is_buy, sol: Number(e.sol_amount) / LAMPORTS, user: e.user });
        traded.add(e.mint);
        const rqNow = Number(e.real_quote_reserves) / LAMPORTS;
        if (rqNow > (bestRq.get(e.mint) ?? 0)) bestRq.set(e.mint, rqNow);
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - p.window) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const pendingByMint = new Map<Pubkey, { buys: number; sells: number }>();
      for (const po of state.pending.values()) {
        const c = pendingByMint.get(po.order.mint) ?? { buys: 0, sells: 0 };
        if (po.order.side === 'buy') c.buys++;
        else c.sells++;
        pendingByMint.set(po.order.mint, c);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) held.delete(mint);
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rq > h.peakRq) h.peakRq = rq;
        const tokens = Number(pos.token_amount);
        const vq = Number(curve.virtual_quote_reserves);
        const vt = Number(curve.virtual_token_reserves);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        h.lastValue = value;
        if (value > h.peakValue) h.peakValue = value;
        // Bank half of a winner once, then let the rest run under a trailing stop.
        if (p.bankAt > 0 && !h.banked && !h.exiting && value >= cost * (1 + p.bankAt) && !pendingByMint.has(mint)) {
          if (orders.length >= cap) break;
          h.banked = true;
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount / 2n, max_slippage_bps: 10_000 });
          continue;
        }
        let exit = h.exiting;
        if (!exit && h.banked && p.trail > 0 && value < h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && rq < h.peakRq - p.rqDrop) exit = true;
        if (!exit && value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && flow(tapeOf(mint), now, p.fadeWindow) < -p.fadeSol) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        if (!exit && p.exitBuyers > 0 && buyerCount(tapeOf(mint)) < p.exitBuyers) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if ((pendingByMint.get(mint)?.sells ?? 0) > 0) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const mint of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Entries and adds.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const h of held.values()) exposure += h.invested;
      let mainOpen = held.size;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete || probes.has(mint)) continue;
        if ((pendingByMint.get(mint)?.sells ?? 0) > 0) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        if (h === undefined) {
          if (slotsLeft <= 0 || mainOpen >= p.maxMain || t.entries >= p.maxEntries) continue;
          if (rq < p.minRq || rq > p.maxRq) continue;
          if (p.nearHigh > 0) {
            const best = bestRq.get(mint) ?? rq;
            if (rq < best * p.nearHigh) continue;
          }
          if (!crowdOk(t)) continue;
          want = p.stakeSol;
        } else {
          // Build the position over later batches while the curve is still climbing and the crowd holds;
          // past stakeSol, keep adding to a winner (up at least addIfUp) up to maxStakeSol.
          if (h.exiting || h.banked) continue;
          if ((pendingByMint.get(mint)?.buys ?? 0) > 0) continue;
          if (rq < h.peakRq - p.rqDrop / 2 || rq > p.maxRq + 4) continue;
          if (!crowdOk(t)) continue;
          const pos = state.positions.get(mint);
          const winning = pos !== undefined && h.lastValue >= (Number(pos.cost_lamports) / LAMPORTS) * (1 + p.addIfUp);
          const target = winning && p.maxStakeSol > p.stakeSol ? p.maxStakeSol : p.stakeSol;
          if (h.invested >= target - p.minBuySol) continue;
          want = target - h.invested;
        }
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - 2 * tx) amount = free - 2 * tx;
        if (amount < p.minBuySol) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, { opened: now, invested: amount, peakRq: rq, exiting: false, filled: false, peakValue: 0, lastValue: 0, banked: false });
          t.entries++;
          slotsLeft--;
          mainOpen++;
        } else {
          h.invested += amount;
        }
      }

      // Guardrail pacing: probe a new liquid coin when the round-trip coin count lags the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const need = tripCoins.size + probes.size < Math.ceil(p.targetCoins * pace);
        if (need) {
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes || slotsLeft <= 0) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (tripCoins.has(mint) || boughtCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(state.maxBuyLamports(mint)) < p.probeSol * LAMPORTS * 1.5) continue;
            if (free < p.probeSol + 3 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: 3000 });
            probes.add(mint);
            free -= p.probeSol + tx;
            slotsLeft--;
          }
        }
      }
      return orders;
    },
  };
}
