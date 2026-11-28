# G-Bank ATM Simulator

**A realistic ATM you can actually use: insert the card, type your PIN on the keypad, withdraw cash and take a printed receipt.**
Built with **vanilla TypeScript, HTML and CSS**. No framework and no runtime dependencies.

[![Live demo](https://img.shields.io/badge/demo-live-10b981?style=for-the-badge)](https://abdullah-alam-dev.github.io/atm-machine-ui/)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![No dependencies](https://img.shields.io/badge/runtime%20deps-0-334155?style=for-the-badge)
![License: MIT](https://img.shields.io/badge/license-MIT-f59e0b?style=for-the-badge)

### ▶ [Try it live](https://abdullah-alam-dev.github.io/atm-machine-ui/): demo PIN `1234`

![Insert card screen](screenshots/01-insert-card.png)

| Main menu with side soft-keys | Cash dispensed + receipt printed |
| --- | --- |
| ![Main menu](screenshots/02-main-menu.png) | ![Cash withdrawal](screenshots/03-cash-withdrawal.png) |

| Printed receipt (downloadable) | Mobile (360px and up) |
| --- | --- |
| ![Receipt](screenshots/04-receipt.png) | <img src="screenshots/05-mobile.png" alt="Mobile layout" width="260"> |

---

## Features

**A physical-feeling machine**
- Screen in a bezel with **8 side soft-keys** lined up with the on-screen options, so you can press either one.
- **PIN pad** with Cancel / Clear / Enter and a tactile bump on the 5, which also works from your **physical keyboard**.
- **Card reader:** the card slides into the slot, and comes back out at the end of the session for you to take.
- **Cash dispenser:** banknotes (Rs 500 / 1,000 / 5,000) slide out and you tap them to collect. Deposits slide notes *into* the slot.
- **Receipt printer:** the paper feeds out line by line. Tap it to view a thermal-style receipt and **download it as `.txt`**.
- Optional **sound effects** synthesised with the Web Audio API (no audio files). You can turn them off.

**Banking rules**
- Masked PIN entry, **3 attempts**, then the **card is retained**. The lock screen has a demo reset.
- **Fast cash** presets, custom amounts, a one-touch *Fast cash Rs 5,000*.
- Withdrawals must be **multiples of Rs 500**, max **Rs 25,000 per withdrawal**, **Rs 50,000 daily limit** (resets each calendar day).
- **Deposit**, **funds transfer** to demo beneficiaries (with a confirm step), **balance inquiry**, **mini statement** with dates.
- **Change PIN** with confirmation. Weak PINs (1111, 1234, 9876…) are rejected.
- Note breakdown (e.g. `1 × 5,000 + 2 × 1,000 + 1 × 500`) and a trace number for every transaction.
- Currency formatted with `Intl.NumberFormat('en-PK', { currency: 'PKR' })` → **Rs 75,000**.

**Session safety**
- **Inactivity timeout:** after 30 s idle, a *"Do you need more time?"* prompt counts down 15 s and then ejects the card.

**Persistence**
- Balance, PIN, history and lock state are saved to `localStorage`. **Reset demo data** restores the defaults.

**Accessibility**
- Every control is a real `<button>`, with visible `:focus-visible` rings and a skip link.
- Screen changes and errors are announced through `aria-live` regions. The receipt opens in a native `<dialog>`.
- `prefers-reduced-motion` turns off the animations. The layout is responsive down to **360px**: on small screens the side soft-keys are hidden and the on-screen options are tapped directly.

## Keyboard

| Key | Action |
| --- | --- |
| `0`–`9` | Type digits |
| `Enter` | Confirm / insert card / take card |
| `Backspace` | Delete last digit |
| `Delete` | Clear entry |
| `Esc` | Cancel / back / eject |

## Tech stack

- **TypeScript 5** in `strict` mode, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `verbatimModuleSyntax`
- Native **ES modules** compiled by `tsc` (no bundler)
- Hand-written **CSS** (grid, custom properties, `:has()`, `conic-gradient`, `clip-path`)
- **GitHub Actions** builds the site and deploys it to **GitHub Pages**

## Architecture

```
src/
├── atm.ts       # Domain: Atm class, rules, validation, transactions. Pure, no DOM. Clock is injected.
├── money.ts     # Intl currency/date formatting, banknote breakdown (pure)
├── receipt.ts   # Builds fixed-width thermal receipts as text (pure)
├── storage.ts   # localStorage adapters with runtime validation of saved state
├── sound.ts     # Web Audio beeps (lazy AudioContext)
├── dom.ts       # Tiny typed DOM helpers (h(), byId())
├── ui.ts        # Screen state machine + device animations (card, cash, receipt)
└── main.ts      # Composition root: wires domain ↔ storage ↔ UI
index.html       # Machine markup (loads dist/main.js as an ES module)
style.css        # All styling
```

Design notes:

- **The domain layer is pure.** `Atm` returns discriminated-union results (`{ ok: true, value } | { ok: false, error }`) and never throws or touches the DOM. Storage subscribes to state changes from the outside.
- **Screens are data.** Each screen is a `ScreenView` with a title, an optional body, soft-key options in slots `L1–L4` / `R1–R4`, and handlers for Enter and Cancel. One renderer lays them out on a 5-row grid. The physical soft-keys share that grid, so they always line up with their labels.
- **Async flows are cancellable.** Ejecting the card or a timeout bumps a session counter, and any pending "Processing…" step sees it and stops.
- **Saved data is not trusted.** Whatever comes out of `localStorage` goes through a type guard (`isAccountState`) before it is used.

## Run locally

```bash
git clone https://github.com/abdullah-alam-dev/atm-machine-ui.git
cd atm-machine-ui
npm install
npm run build        # compiles src/ → dist/
npx http-server .    # or any static server (ES modules don't load over file://)
```

Then open the printed URL. Use `npm run watch` to recompile while you edit.

> **Screenshot mode:** append `#demo=menu`, `#demo=withdraw`, `#demo=receipt` or `#demo=statement` to the URL. This runs a scripted walkthrough at high speed and never touches your saved data.

## Deployment

`.github/workflows/deploy.yml` runs on every push to `main`: `npm ci` → `npm run build` → copies `index.html`, `style.css` and `dist/` into `_site` → deploys with `actions/deploy-pages`.
All asset paths are relative, so the site works under `/atm-machine-ui/`.
To enable it, open **Settings → Pages** and set **Source** to **GitHub Actions**.

## Built for SMIT

This project began as an assignment for the **Saylani Mass IT Training (SMIT)** program: a simple web ATM with a PIN check, withdraw, deposit and the last 5 transactions. I rebuilt it into a full simulator to practise clean TypeScript architecture, accessible UI and detailed CSS.

*G-Bank is a fictional bank. No real money or banking data is involved.*

## Author

**Abdullah Alam**, [github.com/abdullah-alam-dev](https://github.com/abdullah-alam-dev)

Licensed under the [MIT License](LICENSE).
