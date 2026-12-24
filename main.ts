// Crowd-confirmed graduation rider: the entry the grader runs as `node /bot/main.ts`.
// The strategy lives in strategy.ts; vendor/makefun-bot.ts is the kit's SDK shim, unchanged.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
