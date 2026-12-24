# Google Form Gemini Helper (Tampermonkey Userscript)

A lightweight, client-side Tampermonkey userscript for testing and practicing with Google Forms using the Gemini API free tier — **no server required, no auto-submit**.

## Install (1-tap in Tampermonkey)

1. Install **Tampermonkey** (on Android: use **Firefox for Android** + Tampermonkey).
2. Open the raw userscript URL:  
   https://raw.githubusercontent.com/tanukikung/google-form-gemini-helper/main/google-form-gemini-helper.user.js
3. Tap **Install** when Tampermonkey prompts you.

## Setup

1. Get a free Gemini API key at https://aistudio.google.com/apikey
2. Open a Google Form you want to test/practice on.
3. Tap the **`⚙`** button at the bottom-right, paste your API key, and tap **บันทึกการตั้งค่า**.
4. Tap **`AI หน้านี้`** to analyze questions on the current page.

## Features (v2.0.1)

- Direct Gemini API calls via `GM_xmlhttpRequest` (no backend server required)
- `GM_addStyle` + `createElement`-based startup UI (safer under page CSP / Trusted Types)
- Supports `radio`, `checkbox`, `text`/`textarea`, `dropdown`, `scale`, `grid`, and image-based questions/options
- Confidence badges (`high` / `medium` / `low`) with optional auto-verify on low-confidence items using `gemini-3.8-flash`
- Batch chunking + auto-retry (`429` / `5xx` / timeout)
- Cross-page reading context memory (`sessionStorage`)
- **Never clicks Next or Submit automatically**
