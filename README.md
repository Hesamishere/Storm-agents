# Storm Agents

A personal multi-agent chat workspace powered by Cloudflare Workers and FreeModel.

## Stack
- React + Vite + TypeScript
- Cloudflare Workers (API backend and static asset hosting)
- FreeModel OpenAI-compatible API: https://freemodel.in/v1

## Features in this MVP
- Solo chat with configurable agent personas
- Agent Council: parallel agent responses plus moderator synthesis
- Fetches available model IDs from FreeModel at runtime
- API key stored as a Cloudflare Worker secret, never in browser code

## Local development
1. Install Node.js 20+.
2. Run `npm install`.
3. Create `.dev.vars` with:
   ```
   FREEMODEL_API_KEY=your_key_here
   ```
4. Run `npm run dev`.

## Deploy
Set the secret:
```bash
npx wrangler secret put FREEMODEL_API_KEY
```
Then:
```bash
npm run deploy
```

The FreeModel key must never be committed to this repository. Model availability and plan limits are controlled by FreeModel.