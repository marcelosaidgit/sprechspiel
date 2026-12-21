# Imaginary friend: German roleplay web app

Installable web app (PWA) for the German roleplay game. Plain HTML, CSS and JavaScript: no build step, no server, no backend.

## How it runs
- The browser calls the AI directly with the player's own keys, stored only in that browser (localStorage).
- Order: Gemini newest Flash → Gemini Flash-Lite → OpenRouter free models (up to 4). A model that reports its daily quota is used up is skipped until it resets (Gemini: midnight Pacific).
- Model lists are fetched live from Google and OpenRouter, so renamed or retired models don't break it.
- The model answers in JSON (segments + annotations). If a reply isn't valid JSON it is shown as plain text.
- The comprehension-level counter is computed by the app (clarifications per 100 simulator words, target 0.3–1.0). Deficiencies come from the model at END.
- Player profile: Settings → Player profile (copy, download as .txt, import).

## Free keys
- Gemini: https://aistudio.google.com/apikey (free tier; your actual limits are shown at https://aistudio.google.com/rate-limit)
- OpenRouter: https://openrouter.ai/keys (free models: 20 requests/min, 50/day; 1,000/day after a one-time $10 credit purchase)

## Hosting (any static host)
- **GitHub Pages:** put these files in a public repo → Settings → Pages → Deploy from branch `main`, folder `/`.
- **Cloudflare Pages:** Workers & Pages → Create → Pages → Upload assets → drop this folder.
- Local test: `npx http-server .` and open http://localhost:8080 (a service worker needs http(s), not file://).

## Install on a phone
- Android (Chrome): menu ⋮ → Install app.
- iPhone (Safari): Share → Add to Home Screen.

## Files
- `index.html`, `css/styles.css`: UI
- `js/app.js`: game state, rendering, annotations, settings, profile
- `js/llm.js`: Gemini and OpenRouter calls, fallback, JSON parsing
- `js/prompt.js`: the game rules and the reply format sent to the model
- `manifest.webmanifest`, `sw.js`, `icons/`: install and offline support
