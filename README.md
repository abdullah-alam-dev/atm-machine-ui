<div align="center">

<img src="docs/readme/hero.svg" width="100%" alt="Animated G-Bank ATM: card sliding in, keypad lighting up and cash dispensing — demo PIN 1234"/>


# 🏧 G-Bank ATM Simulator
### *Insert the card. Feel the machine.*

**A realistic ATM you can actually use — card reader, PIN pad, cash dispenser, receipt printer —<br/>built with vanilla TypeScript and zero runtime dependencies. Demo PIN: `1234`.**

[![Live demo](https://img.shields.io/badge/demo-live-10b981?style=for-the-badge)](https://abdullah-alam-dev.github.io/atm-machine-ui/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![No dependencies](https://img.shields.io/badge/runtime_deps-0-334155?style=for-the-badge)](#-how-it-works)
[![License: MIT](https://img.shields.io/badge/license-MIT-f59e0b?style=for-the-badge)](LICENSE)

| 🔢 8 side soft-keys | 🔐 3 PIN attempts, then card retained | 💵 Rs 500 / 1,000 / 5,000 notes | 🧾 Downloadable receipt | 📱 Responsive to 360px |
|:---:|:---:|:---:|:---:|:---:|
| aligned with on-screen options | weak PINs rejected on change | animated dispenser, tap to collect | thermal-style, feeds out line by line | soft-keys yield to touch |

<img src="docs/readme/cash-receipt.svg" width="100%" alt="Animated cash dispensing and thermal receipt printing"/>

## [▶ Use the machine — demo PIN `1234`](https://abdullah-alam-dev.github.io/atm-machine-ui/)

[**Your first 60 seconds**](#-your-first-60-seconds) · [**Features**](#-features) · [**How it works**](#-how-it-works) · [**Run locally**](#-run-locally) · [**Honest scope**](#-honest-scope)

<br/>

<img src="screenshots/01-insert-card.png" alt="G-Bank ATM insert-card screen" width="88%"/>

<sub><i>The machine, waiting for your card. G-Bank is fictional — no real money, no real banking data.</i></sub>

</div>

---

## ✨ Your first 60 seconds

1. **Insert the card.** It slides into the reader slot — because of course it does — and the screen wakes up.
2. **Type your PIN** (`1234`) on the tactile keypad, bump on the 5 and all, or just use your physical keyboard. Three wrong attempts and the machine keeps your card, like the real ones do.
3. **Pick from the main menu** using the eight side soft-keys lined up with the on-screen options, exactly like standing in front of the hardware.
4. **Withdraw cash.** Banknotes — Rs 500, 1,000, 5,000 — slide out of the dispenser. Tap them to collect. The breakdown is honest arithmetic: `1 × 5,000 + 2 × 1,000 + 1 × 500`.
5. **Take your receipt.** Paper feeds out line by line; tap it to read the thermal-style receipt and download it as `.txt`, trace number included.
6. **Walk away mid-session** and the machine notices: 30 seconds idle brings *"Do you need more time?"*, a 15-second countdown, then your card is ejected. Session safety, simulated faithfully.

Balance, PIN, history, and lock state persist in `localStorage` between visits. **Reset demo data** restores the defaults whenever you've spent it all.

<div align="center">

| Main menu with side soft-keys | Cash dispensed + receipt printed |
|:---:|:---:|
| ![Main menu](screenshots/02-main-menu.png) | ![Cash withdrawal](screenshots/03-cash-withdrawal.png) |
| **Printed receipt (downloadable)** | **Mobile (360px and up)** |
| ![Receipt](screenshots/04-receipt.png) | <img src="screenshots/05-mobile.png" alt="Mobile layout" width="260"/> |

</div>

---

## 🌟 Features

**A physical-feeling machine**
- Screen in a bezel with **8 side soft-keys** lined up with the on-screen options — press either one.
- **PIN pad** with Cancel / Clear / Enter and a tactile bump on the 5; works from your **physical keyboard** too.
- **Card reader:** the card slides in, and comes back out at the end of the session for you to take.
- **Cash dispenser:** banknotes slide out, tap to collect. Deposits slide notes *into* the slot.
- **Receipt printer:** paper feeds out line by line; tap to view and **download as `.txt`**.
- Optional **sound effects** synthesised with the Web Audio API — no audio files. Mutable, naturally.

**Banking rules, taken seriously**
- Masked PIN entry, **3 attempts**, then the **card is retained** (lock screen has a demo reset).
- **Fast cash** presets, custom amounts, one-touch *Fast cash Rs 5,000*.
- Withdrawals in **multiples of Rs 500**, max **Rs 25,000 per withdrawal**, **Rs 50,000 daily limit** resetting each calendar day.
- **Deposit**, **funds transfer** to demo beneficiaries with a confirm step, **balance inquiry**, **mini statement** with dates.
- **Change PIN** with confirmation; weak PINs (`1111`, `1234`, `9876`…) rejected.
- Note breakdown and a trace number for every transaction; currency via `Intl.NumberFormat('en-PK', { currency: 'PKR' })` → **Rs 75,000**.

**Session safety & persistence**
- **Inactivity timeout:** 30 s idle → *"Do you need more time?"* → 15 s countdown → card ejected.
- Balance, PIN, history, and lock state saved to `localStorage`; **Reset demo data** restores defaults.

**Accessibility**
- Every control is a real `<button>` with visible `:focus-visible` rings and a skip link.
- Screen changes and errors announced through `aria-live`; receipt opens in a native `<dialog>`.
- `prefers-reduced-motion` turns animations off. Responsive down to **360px**, where side soft-keys hide and on-screen options are tapped directly.

| Key | Action |
|---|---|
| `0`–`9` | Type digits |
| `Enter` | Confirm / insert card / take card |
| `Backspace` | Delete last digit |
| `Delete` | Clear entry |
| `Esc` | Cancel / back / eject |

---

## 🧠 How it works

```mermaid
flowchart LR
    UI[ui.ts<br/>screen state machine<br/>card · cash · receipt animation] --> Domain[atm.ts<br/>pure domain rules<br/>never throws, no DOM]
    Domain --> Money[money.ts<br/>PKR formatting · note breakdown]
    Domain --> Receipt[receipt.ts<br/>fixed-width thermal text]
    Domain -. state changes .-> Storage[storage.ts<br/>localStorage + runtime validation]
    UI --> Sound[sound.ts<br/>Web Audio beeps]
    Main[main.ts<br/>composition root] --> UI
    Main --> Domain
```

- **The domain layer is pure.** `Atm` returns discriminated-union results (`{ ok: true, value } | { ok: false, error }`), never throws, never touches the DOM. The clock is injected; storage subscribes to state changes from the outside.
- **Screens are data.** Each screen is a `ScreenView` — title, optional body, soft-key options in slots `L1–L4` / `R1–R4`, Enter/Cancel handlers. One renderer lays them out on a 5-row grid that the physical soft-keys share, so they always line up with their labels.
- **Async flows are cancellable.** Ejecting the card or a timeout bumps a session counter; any pending "Processing…" step sees it and stops.
- **Saved data is not trusted.** Whatever comes out of `localStorage` passes a type guard (`isAccountState`) before use.

**Stack:** TypeScript 5 in `strict` mode plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax` · native ES modules compiled by `tsc`, no bundler · hand-written CSS (grid, custom properties, `:has()`, `conic-gradient`, `clip-path`) · GitHub Actions → GitHub Pages. **Zero runtime dependencies.**

```text
src/
├── atm.ts       Domain: Atm class, rules, validation, transactions (pure)
├── money.ts     Intl currency/date formatting, banknote breakdown (pure)
├── receipt.ts   Fixed-width thermal receipts as text (pure)
├── storage.ts   localStorage adapters with runtime validation
├── sound.ts     Web Audio beeps (lazy AudioContext)
├── dom.ts       Tiny typed DOM helpers (h(), byId())
├── ui.ts        Screen state machine + device animations
└── main.ts      Composition root: wires domain ↔ storage ↔ UI
index.html       Machine markup (loads dist/main.js as an ES module)
style.css        All styling
```

---

## 🚀 Run locally

```bash
git clone https://github.com/abdullah-alam-dev/atm-machine-ui.git
cd atm-machine-ui
npm install
npm run build        # compiles src/ → dist/
npx http-server .    # any static server (ES modules don't load over file://)
```

Open the printed URL, PIN `1234`. `npm run watch` recompiles while you edit; `npm run typecheck` verifies without emitting.

> **Screenshot mode:** append `#demo=menu`, `#demo=withdraw`, `#demo=receipt`, or `#demo=statement` — a scripted high-speed walkthrough that never touches your saved data.

**Deployment:** [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on every push to `main` — `npm ci` → build → copy `index.html`, `style.css`, `dist/` into `_site` → `actions/deploy-pages`. Relative asset paths, so it works under `/atm-machine-ui/`. Enable via **Settings → Pages → Source: GitHub Actions**.

---

<img src="docs/readme/divider.svg" width="100%" alt=""/>

## ⚖️ Honest scope

This began as an assignment for the **Saylani Mass IT Training (SMIT)** program — a simple web ATM with a PIN check, withdraw, deposit, and the last 5 transactions. It was rebuilt into a full simulator to practise clean TypeScript architecture, accessible UI, and detailed CSS. G-Bank is fictional; the money is imaginary; the engineering — pure domain layer, screens-as-data, cancellable flows, validated persistence — is not.

---

<div align="center">

### *Please take your card. And your receipt. And maybe leave a ⭐.*

**[▶ Use the machine](https://abdullah-alam-dev.github.io/atm-machine-ui/)** · Built by [Abdullah Alam](https://github.com/abdullah-alam-dev) · [MIT](LICENSE)

</div>
