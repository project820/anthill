import { answer } from '../src/login.ts';

export default {
  fetch: (request: Request) => answer(request, { env: process.env, now: Date.now, fetch, log: console.error }),
};
