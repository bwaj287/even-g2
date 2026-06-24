# G2 Starter

Minimal Even Hub plugin starter for Even G2 development.

This project is a Vite + TypeScript WebView app. The phone runs the code, while the glasses handle display and input through the Even Hub SDK.

## Run

```bash
npm install
npm run dev
```

Then either:
- Simulator: `npm run simulate`
- Real glasses: `npm run qr -- --url http://<your-lan-ip>:5173`

Developer Mode must be enabled in the mobile app before QR sideload works.

## Pack for distribution

```bash
npm run build
npm run pack
```

This produces `g2-starter.ehpk`.

## What's in here

| File | Purpose |
|---|---|
| `index.html` | WebView host and fallback text while the glasses surface starts. |
| `src/main.ts` | Creates a single text container and exits on double-tap. |
| `app.json` | Even Hub manifest. No permissions by default. |
| `tsconfig.json` | Standard Vite vanilla-ts config. |
| `vite.config.ts` | Dev server on port 5173, host binding for LAN QR access. |
| `SUBMISSION_CHECKLIST.md` | Local, beta, and submission checks. |

## Next steps

- Run a QR sideload test on the glasses.
- Package a beta build and run the 5 minute lock-screen test.
- Add the first real interaction once the base loop is stable.
