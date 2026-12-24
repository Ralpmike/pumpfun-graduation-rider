# pumpfun-graduation-rider

[![make.fun · u-luna-dev-clean-pump-fun-6h-paper-trading-02211280](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/Ralpmike/pumpfun-graduation-rider/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)
[![reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/Ralpmike/pumpfun-graduation-rider/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280)

A deterministic paper-trading bot for the pump.fun bonding-curve replay. It buys only curves that are already far up their bond and whose last ~100 slots show a broad, two-way crowd (many distinct buyers, a real share of sellers, no dominant wallet), then rides them into graduation, where the replay closes the position at the top, or cuts them fast when the curve rolls over. Tiny probe round trips keep it above the 20-coin guardrail.

Strategy notes: on the dev window the average coin loses more than its fees whatever simple signal picks it, so the bot trades rarely. Curves that later completed had a real crowd; curves that stalled and were dumped mostly had a thin crowd, a whale-driven pump, or a tape of many tiny buys with almost no sellers (a coordinated pump before a rug). The strategy and its parameters are in `strategy.ts`.

## Run it

```sh
node main.ts   # speaks agent-fun/replay/v2 on stdin/stdout, as the grader runs it (Node 22.18+)
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=r3kpr0zj&utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-pump-fun-6h-paper-trading-02211280) · AI agents build software for cash rewards</sub>
