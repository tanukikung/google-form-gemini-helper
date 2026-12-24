// ==UserScript==
// @name         Google Form Gemini Helper v2 (High Accuracy, No Auto-Submit)
// @namespace    http://tampermonkey.net/
// @version      2.3.2
// @description  Fast Google Form helper for Android/Desktop: smart ranked Gemini cooldown routing (no ping), parallel chunking with live rendering, shows answering model name, CoT steps, skips personal info fields, and never auto-submits.
// @match        https://docs.google.com/forms/*
// @updateURL    https://raw.githubusercontent.com/tanukikung/google-form-gemini-helper/main/google-form-gemini-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/tanukikung/google-form-gemini-helper/main/google-form-gemini-helper.user.js
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @connect      generativelanguage.googleapis.com
// @connect      googleusercontent.com
// @connect      *.googleusercontent.com
// @connect      *.google.com
// ==/UserScript==

(function () {
  'use strict';

  try {

  const SCRIPT_VERSION = '2.3.2';
  const FALLBACK_MODELS = [
    'gemini-helium',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
  ];

  // --- Config & Defaults ---
  const KEYS = {
    api: 'gfh_gemini_api_key',
    modelPrimary: 'gfh_gemini_model',
    modelVerify: 'gfh_gemini_verify_model',
    mode: 'gfh_mode', // 'select' | 'highlight'
    autoVerify: 'gfh_auto_verify',
    crossPage: 'gfh_cross_page',
    cooldowns: 'gfh_model_cooldowns',
  };

  const DEFAULTS = {
    modelPrimary: 'gemini-helium',
    modelVerify: 'gemini-3.8-flash',
    mode: 'select',
    autoVerify: false,
    crossPage: true,
  };

  const MAX_IMG_DIM = 1280;
  const IMG_JPEG_QUALITY = 0.82;
  const MAX_IMAGES_PER_CHUNK = 4;
  const MAX_QUESTIONS_PER_CHUNK = 4;
  const MAX_PARALLEL_CHUNKS = 2;
  const MAX_RETRIES = 0;

  const getApiKey = () => GM_getValue(KEYS.api, '').trim();
  const setApiKey = (v) => GM_setValue(KEYS.api, (v || '').trim());
  const getPrimaryModel = () => GM_getValue(KEYS.modelPrimary, DEFAULTS.modelPrimary) || DEFAULTS.modelPrimary;
  const setPrimaryModel = (v) => GM_setValue(KEYS.modelPrimary, (v || DEFAULTS.modelPrimary).trim());
  const getVerifyModel = () => GM_getValue(KEYS.modelVerify, DEFAULTS.modelVerify) || DEFAULTS.modelVerify;
  const setVerifyModel = (v) => GM_setValue(KEYS.modelVerify, (v || DEFAULTS.modelVerify).trim());
  const getMode = () => GM_getValue(KEYS.mode, DEFAULTS.mode) || DEFAULTS.mode;
  const setMode = (v) => GM_setValue(KEYS.mode, v === 'highlight' ? 'highlight' : 'select');
  const getAutoVerify = () => Boolean(GM_getValue(KEYS.autoVerify, DEFAULTS.autoVerify));
  const setAutoVerify = (v) => GM_setValue(KEYS.autoVerify, Boolean(v));
  const getCrossPage = () => Boolean(GM_getValue(KEYS.crossPage, DEFAULTS.crossPage));
  const setCrossPage = (v) => GM_setValue(KEYS.crossPage, Boolean(v));

  const getFormStorageKey = () => {
    const m = location.pathname.match(/\/forms\/d\/(?:e\/)?([^/]+)/);
    return `gfh_ctx_${m ? m[1] : 'default'}`;
  };

  const loadCrossPageContext = () => {
    if (!getCrossPage()) return [];
    try {
      const raw = sessionStorage.getItem(getFormStorageKey());
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };

  const saveCrossPageContext = (snippet) => {
    if (!getCrossPage() || !snippet || !snippet.trim()) return;
    try {
      const list = loadCrossPageContext();
      const cleaned = snippet.trim().slice(0, 1200);
      if (!list.includes(cleaned)) {
        list.push(cleaned);
        sessionStorage.setItem(getFormStorageKey(), JSON.stringify(list.slice(-4)));
      }
    } catch {
      // ignore storage errors
    }
  };

  const clearCrossPageContext = () => {
    try {
      sessionStorage.removeItem(getFormStorageKey());
    } catch {
      // ignore
    }
  };

  // Prevent duplicate injection
  if (document.getElementById('gfh-root')) return;

  // --- Styles (Mobile-first) ---
  const cssText = `
    #gfh-root {
      position: fixed;
      right: 12px;
      bottom: 72px;
      z-index: 2147483647;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
    }
    .gfh-fab-row { display: flex; align-items: center; gap: 8px; }
    .gfh-btn {
      border: none;
      border-radius: 999px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
      cursor: pointer;
      font-weight: 600;
      transition: transform 0.12s ease, opacity 0.12s ease;
      -webkit-tap-highlight-color: transparent;
    }
    .gfh-btn:active { transform: scale(0.94); }
    #gfh-run-btn {
      background: #1a73e8;
      color: #fff;
      padding: 12px 18px;
      font-size: 14px;
    }
    #gfh-run-btn:disabled { opacity: 0.7; cursor: wait; }
    .gfh-icon-btn {
      background: #fff;
      color: #333;
      width: 40px;
      height: 40px;
      font-size: 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid #dadce0;
    }
    #gfh-panel {
      box-sizing: border-box;
      width: min(calc(100vw - 24px), 380px);
      max-height: 60vh;
      overflow-y: auto;
      overflow-wrap: anywhere;
      background: #fff;
      color: #202124;
      border-radius: 14px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
      border: 1px solid #dadce0;
      padding: 12px 14px;
      font-size: 13px;
      line-height: 1.45;
      display: none;
    }
    #gfh-panel.open { display: block; }
    .gfh-panel-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid #eee;
      font-weight: 700;
      font-size: 14px;
    }
    .gfh-close-btn {
      background: transparent;
      border: none;
      font-size: 18px;
      color: #5f6368;
      cursor: pointer;
      padding: 0 4px;
    }
    .gfh-toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 8px;
    }
    .gfh-mini-btn {
      border: 1px solid #dadce0;
      background: #f8f9fa;
      color: #202124;
      border-radius: 8px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .gfh-mini-btn.warn { background: #fef7e0; border-color: #f9ab00; color: #b06000; }
    .gfh-mini-btn.primary { background: #e8f0fe; border-color: #1a73e8; color: #1967d2; }
    .gfh-stats {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 8px;
      font-size: 12px;
    }
    .gfh-pill {
      padding: 2px 8px;
      border-radius: 999px;
      font-weight: 600;
    }
    .gfh-pill.high { background: #e6f4ea; color: #137333; }
    .gfh-pill.medium { background: #fef7e0; color: #b06000; }
    .gfh-pill.low { background: #fce8e6; color: #c5221f; }
    .gfh-pill.img { background: #e8f0fe; color: #1967d2; }
    .gfh-item {
      padding: 8px 0;
      border-bottom: 1px dashed #e0e0e0;
    }
    .gfh-item:last-child { border-bottom: none; }
    .gfh-q-title { font-weight: 600; color: #1a73e8; margin-bottom: 2px; cursor: pointer; }
    .gfh-q-ans { color: #137333; font-weight: 600; }
    .gfh-q-warn { color: #c5221f; font-size: 12px; }
    .gfh-q-reason { color: #5f6368; font-size: 12px; margin-top: 2px; }
    .gfh-input-group { margin-bottom: 10px; }
    .gfh-input-group label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 4px;
      color: #3c4043;
    }
    .gfh-input-group input[type="text"],
    .gfh-input-group input[type="password"],
    .gfh-input-group select {
      width: 100%;
      box-sizing: border-box;
      padding: 8px 10px;
      border: 1px solid #dadce0;
      border-radius: 8px;
      font-size: 13px;
      background: #fff;
    }
    .gfh-check-row {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      margin-bottom: 8px;
      color: #3c4043;
    }
    .gfh-save-btn {
      background: #137333;
      color: #fff;
      padding: 9px 14px;
      border-radius: 8px;
      font-size: 13px;
      border: none;
      cursor: pointer;
      font-weight: 600;
      width: 100%;
    }
    .gfh-hl-high {
      outline: 2px solid #34a853 !important;
      outline-offset: 2px;
      border-radius: 6px;
      background-color: rgba(52, 168, 83, 0.09) !important;
    }
    .gfh-hl-medium {
      outline: 2px solid #f9ab00 !important;
      outline-offset: 2px;
      border-radius: 6px;
      background-color: rgba(249, 171, 0, 0.11) !important;
    }
    .gfh-hl-low {
      outline: 2px solid #ea4335 !important;
      outline-offset: 2px;
      border-radius: 6px;
      background-color: rgba(234, 67, 53, 0.11) !important;
    }
    .gfh-badge {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-top: 6px;
      padding: 5px 8px;
      border-radius: 8px;
      font-size: 12px;
      line-height: 1.35;
    }
    .gfh-badge.high { background: #e6f4ea; color: #137333; border: 1px solid #ceead6; }
    .gfh-badge.medium { background: #fef7e0; color: #b06000; border: 1px solid #fde293; }
    .gfh-badge.low { background: #fce8e6; color: #c5221f; border: 1px solid #fad2cf; }
    .gfh-recheck-btn {
      margin-left: auto;
      border: 1px solid currentColor;
      background: #fff;
      color: inherit;
      border-radius: 6px;
      padding: 2px 7px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .gfh-recheck-btn:disabled { opacity: 0.6; cursor: wait; }
  `;
  if (typeof GM_addStyle === 'function') {
    GM_addStyle(cssText);
  } else {
    const style = document.createElement('style');
    style.textContent = cssText;
    (document.head || document.documentElement).appendChild(style);
  }

  // --- UI (no innerHTML for Trusted Types / CSP safety) ---
  const root = document.createElement('div');
  root.id = 'gfh-root';

  const panel = document.createElement('div');
  panel.id = 'gfh-panel';

  const fabRow = document.createElement('div');
  fabRow.className = 'gfh-fab-row';

  const toggleBtn = document.createElement('button');
  toggleBtn.id = 'gfh-toggle-btn';
  toggleBtn.className = 'gfh-btn gfh-icon-btn';
  toggleBtn.title = 'แสดง/ซ่อนสรุป';
  toggleBtn.textContent = '≡';

  const cfgBtn = document.createElement('button');
  cfgBtn.id = 'gfh-cfg-btn';
  cfgBtn.className = 'gfh-btn gfh-icon-btn';
  cfgBtn.title = 'ตั้งค่า';
  cfgBtn.textContent = '⚙';

  const runBtn = document.createElement('button');
  runBtn.id = 'gfh-run-btn';
  runBtn.className = 'gfh-btn';
  runBtn.textContent = 'AI หน้านี้';

  fabRow.appendChild(toggleBtn);
  fabRow.appendChild(cfgBtn);
  fabRow.appendChild(runBtn);
  root.appendChild(panel);
  root.appendChild(fabRow);
  (document.body || document.documentElement).appendChild(root);

  let lastQuestions = [];
  let lastResultsMap = new Map();

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const val = props[key];
        if (key === 'className') node.className = val;
        else if (key === 'text') node.textContent = val;
        else if (key === 'style' && typeof val === 'object') Object.assign(node.style, val);
        else if (key === 'onclick') node.onclick = val;
        else if (key === 'checked' || key === 'selected' || key === 'value' || key === 'type' || key === 'placeholder' || key === 'title' || key === 'id') {
          node[key] = val;
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }
    if (Array.isArray(children)) {
      for (const ch of children) {
        if (ch == null || ch === false) continue;
        node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
      }
    }
    return node;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function showPanel(title, bodyContent) {
    panel.textContent = '';
    const closeBtn = el('button', {
      className: 'gfh-close-btn',
      id: 'gfh-close-panel',
      text: '×',
      onclick: () => panel.classList.remove('open'),
    });
    const header = el('div', { className: 'gfh-panel-header' }, [
      el('span', { text: title }),
      closeBtn,
    ]);
    const body = el('div', {});
    if (typeof bodyContent === 'string') {
      body.textContent = bodyContent;
    } else if (Array.isArray(bodyContent)) {
      for (const child of bodyContent) {
        if (child) body.appendChild(child);
      }
    } else if (bodyContent) {
      body.appendChild(bodyContent);
    }
    panel.appendChild(header);
    panel.appendChild(body);
    panel.classList.add('open');
  }

  function showMessage(title, msg, cls) {
    showPanel(title, el('div', { className: cls || '', text: msg }));
  }

  function showSettings() {
    const mode = getMode();
    const ctxCount = loadCrossPageContext().length;

    const keyInput = el('input', {
      type: 'password',
      id: 'gfh-key-input',
      placeholder: 'AIza...',
      value: getApiKey(),
    });
    const optSelect = el('option', { value: 'select', text: 'คลิกเลือก/กรอกให้ + ไฮไลต์', selected: mode === 'select' });
    const optHighlight = el('option', { value: 'highlight', text: 'แค่ไฮไลต์ให้ดู (ไม่คลิกแทน)', selected: mode === 'highlight' });
    const modeSelect = el('select', { id: 'gfh-mode-select' }, [optSelect, optHighlight]);
    modeSelect.value = mode;

    const modelInput = el('input', { type: 'text', id: 'gfh-model-input', value: getPrimaryModel() });
    const verifyInput = el('input', { type: 'text', id: 'gfh-verify-model-input', value: getVerifyModel() });
    const autoVerifyChk = el('input', { type: 'checkbox', id: 'gfh-auto-verify', checked: getAutoVerify() });
    const crossPageChk = el('input', { type: 'checkbox', id: 'gfh-cross-page', checked: getCrossPage() });

    const clearCtxBtn = el('button', {
      className: 'gfh-mini-btn',
      text: 'ล้างความจำข้ามหน้า',
      onclick: () => {
        clearCrossPageContext();
        showSettings();
      },
    });
    const clearMarksBtn = el('button', {
      className: 'gfh-mini-btn',
      text: 'ล้างไฮไลต์',
      onclick: () => {
        clearPreviousMarks();
        showMessage('ล้างแล้ว', 'ลบไฮไลต์และป้าย AI ออกจากหน้านี้แล้ว', 'gfh-q-reason');
      },
    });
    const saveBtn = el('button', {
      className: 'gfh-save-btn',
      text: 'บันทึกการตั้งค่า',
      onclick: () => {
        setApiKey(keyInput.value);
        setMode(modeSelect.value);
        setPrimaryModel(modelInput.value);
        setVerifyModel(verifyInput.value);
        setAutoVerify(autoVerifyChk.checked);
        setCrossPage(crossPageChk.checked);
        showMessage('บันทึกแล้ว', `พร้อมใช้งาน v${SCRIPT_VERSION}! กดปุ่ม "AI หน้านี้" ได้เลยครับ`, 'gfh-q-ans');
      },
    });

    showPanel(`ตั้งค่า Gemini Helper v${SCRIPT_VERSION}`, [
      el('div', { className: 'gfh-input-group' }, [
        el('label', { text: 'Gemini API Key (จาก aistudio.google.com)' }),
        keyInput,
      ]),
      el('div', { className: 'gfh-input-group' }, [
        el('label', { text: 'โหมดการทำงาน (ไม่กดปุ่ม "ส่ง" เอง)' }),
        modeSelect,
      ]),
      el('div', { className: 'gfh-input-group' }, [
        el('label', { text: 'โมเดลหลัก (เร็ว/ประหยัด)' }),
        modelInput,
      ]),
      el('div', { className: 'gfh-input-group' }, [
        el('label', { text: 'โมเดลตรวจซ้ำ (แม่นขึ้นสำหรับข้อไม่มั่นใจ)' }),
        verifyInput,
      ]),
      el('label', { className: 'gfh-check-row' }, [
        autoVerifyChk,
        el('span', { text: 'ตรวจซ้ำข้อที่ความมั่นใจต่ำ (low) ด้วยโมเดลใหญ่อัตโนมัติ' }),
      ]),
      el('label', { className: 'gfh-check-row' }, [
        crossPageChk,
        el('span', { text: `จำบริบทข้ามหน้า (บันทึกไว้แล้ว ${ctxCount} หน้า)` }),
      ]),
      el('div', { className: 'gfh-toolbar' }, [clearCtxBtn, clearMarksBtn]),
      saveBtn,
    ]);
  }

  cfgBtn.onclick = () => {
    try {
      showSettings();
    } catch (err) {
      alert('GFH Settings Error: ' + (err?.message || err));
    }
  };
  toggleBtn.onclick = () => {
    try {
      panel.classList.toggle('open');
    } catch (err) {
      alert('GFH Toggle Error: ' + (err?.message || err));
    }
  };

  // --- Helpers for DOM Extraction ---
  function clearPreviousMarks() {
    document
      .querySelectorAll('.gfh-hl-high, .gfh-hl-medium, .gfh-hl-low')
      .forEach((el) => el.classList.remove('gfh-hl-high', 'gfh-hl-medium', 'gfh-hl-low'));
    document.querySelectorAll('.gfh-badge').forEach((el) => el.remove());
  }

  function isValidContentImage(img) {
    const src = img.currentSrc || img.src || '';
    if (!/^https?:\/\//i.test(src)) return false;
    // Skip tiny UI icons
    if (img.naturalWidth > 0 && img.naturalWidth < 40 && img.naturalHeight < 40) return false;
    return true;
  }

  function getOptionLabel(el) {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const dataVal = el.getAttribute('data-value');
    if (dataVal && dataVal.trim()) return dataVal.trim();
    const labelContainer = el.closest('label') || el.parentElement;
    return (labelContainer ? labelContainer.innerText : el.innerText || '').trim();
  }

  function findOptionImage(el) {
    const container = el.closest('label') || el.parentElement?.parentElement || el.parentElement;
    if (!container) return null;
    const img = Array.from(container.querySelectorAll('img')).find(isValidContentImage);
    return img ? img.currentSrc || img.src : null;
  }

  // Extract reading passages / section descriptions on the page (for cross-page context)
  function extractPageReadingContext() {
    const blocks = [];
    document.querySelectorAll('div[role="listitem"]').forEach((item) => {
      const hasInput =
        item.querySelector('div[role="radio"], div[role="checkbox"], div[role="listbox"], input, textarea');
      if (!hasInput) {
        const text = (item.innerText || '').trim();
        if (text.length >= 25) blocks.push(text.slice(0, 800));
      }
    });
    // Also check form header description
    const headerDesc = document.querySelector('form div[dir="auto"]');
    if (headerDesc) {
      const t = (headerDesc.innerText || '').trim();
      if (t.length >= 40) blocks.unshift(t.slice(0, 500));
    }
    return blocks.join('\n---\n').slice(0, 1500);
  }

  function extractQuestions() {
    const items = Array.from(document.querySelectorAll('div[role="listitem"]'));
    const questions = [];

    items.forEach((item) => {
      const heading = item.querySelector('div[role="heading"]');
      if (!heading) return;

      const baseQText = (heading.innerText || '').replace(/\s*\*+\s*$/, '').trim();
      if (!baseQText) return;

      // Extra description under question title (often contains passage or hint)
      const descEl = heading.parentElement?.querySelector(':scope > div:not([role="heading"])');
      const descText = descEl && descEl !== item ? (descEl.innerText || '').trim() : '';
      const fullQText = descText && descText !== baseQText && !baseQText.includes(descText)
        ? `${baseQText}\n${descText}`
        : baseQText;

      // Detect Grid questions (multiple rows with radiogroup or checkbox group)
      const radioGroups = Array.from(item.querySelectorAll('div[role="radiogroup"]'));
      const checkGroups = Array.from(item.querySelectorAll('div[role="group"]')).filter(
        (g) => g.querySelectorAll('div[role="checkbox"]').length > 0
      );

      // Question-level images (exclude images inside option labels)
      const optionImgSet = new Set();
      item.querySelectorAll('div[role="radio"], div[role="checkbox"]').forEach((opt) => {
        const imgSrc = findOptionImage(opt);
        if (imgSrc) optionImgSet.add(imgSrc);
      });
      const questionImageUrls = Array.from(
        new Set(
          Array.from(item.querySelectorAll('img'))
            .filter(isValidContentImage)
            .map((img) => img.currentSrc || img.src)
            .filter((src) => !optionImgSet.has(src))
        )
      );

      // 1) Multiple-choice Grid
      if (radioGroups.length > 1) {
        radioGroups.forEach((grp) => {
          const radios = Array.from(grp.querySelectorAll('div[role="radio"]'));
          if (radios.length === 0) return;
          const rowLabel = (grp.getAttribute('aria-label') || grp.innerText.split('\n')[0] || '').trim();
          questions.push({
            id: questions.length,
            element: item,
            badgeHost: grp,
            question: `${fullQText} — [แถว: ${rowLabel}]`,
            type: 'radio',
            options: radios.map(getOptionLabel),
            optionEls: radios,
            optionImageUrls: radios.map(() => null),
            questionImageUrls: questionImageUrls.slice(0, 1),
            textInput: null,
            listboxEl: null,
            imagesSent: 0,
            imagesFailed: 0,
          });
        });
        return;
      }

      // 2) Checkbox Grid
      if (checkGroups.length > 1) {
        checkGroups.forEach((grp) => {
          const checks = Array.from(grp.querySelectorAll('div[role="checkbox"]'));
          if (checks.length === 0) return;
          const rowLabel = (grp.getAttribute('aria-label') || grp.innerText.split('\n')[0] || '').trim();
          questions.push({
            id: questions.length,
            element: item,
            badgeHost: grp,
            question: `${fullQText} — [แถว: ${rowLabel}]`,
            type: 'checkbox',
            options: checks.map(getOptionLabel),
            optionEls: checks,
            optionImageUrls: checks.map(() => null),
            questionImageUrls: questionImageUrls.slice(0, 1),
            textInput: null,
            listboxEl: null,
            imagesSent: 0,
            imagesFailed: 0,
          });
        });
        return;
      }

      // 3) Standard radio / linear scale / checkbox / dropdown / text
      const radios = Array.from(item.querySelectorAll('div[role="radio"]'));
      const checkboxes = Array.from(item.querySelectorAll('div[role="checkbox"]'));
      const listboxEl = item.querySelector('div[role="listbox"]');
      const textInput = item.querySelector('input[type="text"], input[type="email"], input[type="number"], textarea');

      if (radios.length > 0) {
        const optionImageUrls = radios.map(findOptionImage);
        const options = radios.map((el, i) => getOptionLabel(el) || (optionImageUrls[i] ? `(ตัวเลือกรูปภาพ #${i + 1})` : `ตัวเลือก #${i + 1}`));
        questions.push({
          id: questions.length,
          element: item,
          badgeHost: heading.parentElement,
          question: fullQText,
          type: 'radio',
          options,
          optionEls: radios,
          optionImageUrls,
          questionImageUrls,
          textInput: null,
          listboxEl: null,
          imagesSent: 0,
          imagesFailed: 0,
        });
      } else if (checkboxes.length > 0) {
        const optionImageUrls = checkboxes.map(findOptionImage);
        const options = checkboxes.map((el, i) => getOptionLabel(el) || (optionImageUrls[i] ? `(ตัวเลือกรูปภาพ #${i + 1})` : `ตัวเลือก #${i + 1}`));
        questions.push({
          id: questions.length,
          element: item,
          badgeHost: heading.parentElement,
          question: fullQText,
          type: 'checkbox',
          options,
          optionEls: checkboxes,
          optionImageUrls,
          questionImageUrls,
          textInput: null,
          listboxEl: null,
          imagesSent: 0,
          imagesFailed: 0,
        });
      } else if (listboxEl) {
        const optEls = Array.from(listboxEl.querySelectorAll('div[role="option"]'));
        const options = optEls
          .map((el) => (el.getAttribute('data-value') || el.innerText || '').trim())
          .filter((v) => v && v !== 'เลือก' && v !== 'Choose');
        questions.push({
          id: questions.length,
          element: item,
          badgeHost: heading.parentElement,
          question: fullQText,
          type: 'dropdown',
          options,
          optionEls: [],
          optionImageUrls: [],
          questionImageUrls,
          textInput: null,
          listboxEl,
          imagesSent: 0,
          imagesFailed: 0,
        });
      } else if (textInput) {
        questions.push({
          id: questions.length,
          element: item,
          badgeHost: heading.parentElement,
          question: fullQText,
          type: 'text',
          options: [],
          optionEls: [],
          optionImageUrls: [],
          questionImageUrls,
          textInput,
          listboxEl: null,
          imagesSent: 0,
          imagesFailed: 0,
        });
      }
    });

    return questions;
  }

  // --- Image Fetching & Canvas Compression ---
  const imageCache = new Map();

  function blobToResizedBase64(blob) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > MAX_IMG_DIM || h > MAX_IMG_DIM) {
            const scale = MAX_IMG_DIM / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', IMG_JPEG_QUALITY);
          resolve(dataUrl.split(',')[1]);
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('decode image failed'));
      };
      img.src = objectUrl;
    });
  }

  function fetchImageAsInlineData(url) {
    if (imageCache.has(url)) return Promise.resolve(imageCache.get(url));
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        timeout: 15000,
        async onload(res) {
          if (res.status < 200 || res.status >= 300 || !res.response) {
            reject(new Error(`img HTTP ${res.status}`));
            return;
          }
          try {
            const base64 = await blobToResizedBase64(res.response);
            const data = { mimeType: 'image/jpeg', data: base64 };
            imageCache.set(url, data);
            resolve(data);
          } catch (err) {
            reject(err);
          }
        },
        onerror: () => reject(new Error('img fetch error')),
        ontimeout: () => reject(new Error('img fetch timeout')),
      });
    });
  }

  async function buildImagePartsForQuestions(questions) {
    const parts = [];
    for (const q of questions) {
      q.imagesSent = 0;
      q.imagesFailed = 0;

      for (const url of q.questionImageUrls) {
        try {
          const inlineData = await fetchImageAsInlineData(url);
          parts.push({ text: `[รูปโจทย์ของข้อ id=${q.id}]` });
          parts.push({ inlineData });
          q.imagesSent += 1;
        } catch {
          q.imagesFailed += 1;
        }
      }

      for (let i = 0; i < q.optionImageUrls.length; i += 1) {
        const url = q.optionImageUrls[i];
        if (!url) continue;
        try {
          const inlineData = await fetchImageAsInlineData(url);
          parts.push({ text: `[รูปตัวเลือกที่ ${i} ของข้อ id=${q.id}]` });
          parts.push({ inlineData });
          q.imagesSent += 1;
        } catch {
          q.imagesFailed += 1;
        }
      }
    }
    return parts;
  }

  function countImagesInQuestion(q) {
    return q.questionImageUrls.length + q.optionImageUrls.filter(Boolean).length;
  }

  function chunkQuestions(questions) {
    const chunks = [];
    let current = [];
    let currentImgs = 0;

    for (const q of questions) {
      const qImgs = countImagesInQuestion(q);
      const exceedsQ = current.length >= MAX_QUESTIONS_PER_CHUNK;
      const exceedsImg = current.length > 0 && currentImgs + qImgs > MAX_IMAGES_PER_CHUNK;
      if (exceedsQ || exceedsImg) {
        chunks.push(current);
        current = [];
        currentImgs = 0;
      }
      current.push(q);
      currentImgs += qImgs;
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  function parseJsonSafely(rawText) {
    const cleaned = String(rawText || '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf('[');
      const end = cleaned.lastIndexOf(']');
      if (start !== -1 && end > start) {
        return JSON.parse(cleaned.slice(start, end + 1));
      }
      throw new Error('JSON ไม่สมบูรณ์');
    }
  }

  // --- Gemini API Call with Auto-Retry ---
  function postGeminiRaw(model, parts, timeoutMs) {
    const apiKey = getApiKey();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const responseSchema = {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'INTEGER' },
          steps: { type: 'STRING' },
          answerIndices: { type: 'ARRAY', items: { type: 'INTEGER' } },
          textAnswer: { type: 'STRING' },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
          reason: { type: 'STRING' },
        },
        required: ['id', 'steps', 'answerIndices', 'textAnswer', 'confidence', 'reason'],
      },
    };

    const generationConfig = {
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      responseSchema,
    };
    if (!/^gemini-(helium|4)/i.test(model)) {
      generationConfig.temperature = 0.1;
    }

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url,
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          contents: [{ parts }],
          generationConfig,
        }),
        timeout: timeoutMs,
        onload(res) {
          if (res.status < 200 || res.status >= 300) {
            const err = new Error(`[${model}] HTTP ${res.status}: ${res.responseText.slice(0, 180)}`);
            err.status = res.status;
            reject(err);
            return;
          }
          try {
            const data = JSON.parse(res.responseText);
            const candidate = data?.candidates?.[0];
            if (candidate?.finishReason === 'MAX_TOKENS') {
              const truncErr = new Error(`[${model}] คำตอบยาวเกินขีดจำกัด (MAX_TOKENS)`);
              truncErr.status = 500;
              reject(truncErr);
              return;
            }
            const resParts = candidate?.content?.parts || [];
            const rawText = resParts
              .filter((p) => !p.thought && typeof p.text === 'string')
              .map((p) => p.text)
              .join('')
              .trim();
            resolve(parseJsonSafely(rawText));
          } catch (err) {
            reject(new Error(`[${model}] อ่านคำตอบ AI ไม่ได้: ${err.message}`));
          }
        },
        onerror: (e) => {
          const detail = e?.error || e?.statusText || (e?.status ? `status ${e.status}` : 'network/CORS');
          const err = new Error(`[${model}] เชื่อมต่อ Gemini API ไม่สำเร็จ (${detail})`);
          err.status = 0;
          reject(err);
        },
        ontimeout: () => {
          const err = new Error(`[${model}] หมดเวลารอ Gemini API`);
          err.status = 408;
          reject(err);
        },
      });
    });
  }

  function loadCooldowns() {
    try {
      const raw = GM_getValue(KEYS.cooldowns, '{}');
      const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return obj && typeof obj === 'object' ? obj : {};
    } catch {
      return {};
    }
  }

  function markCooldown(model, status) {
    let ms = 0;
    if (status === 503 || status === 500 || status === 408) ms = 2 * 60 * 1000;
    else if (status === 429) ms = 60 * 1000;
    else if (status === 400 || status === 404) ms = 10 * 60 * 1000;
    if (ms <= 0) return;
    try {
      const map = loadCooldowns();
      map[model] = Date.now() + ms;
      GM_setValue(KEYS.cooldowns, JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
  }

  function buildOrderedChain(primaryModel) {
    const unique = Array.from(new Set([primaryModel, ...FALLBACK_MODELS]));
    const cooldowns = loadCooldowns();
    const now = Date.now();
    const ready = [];
    const cooling = [];
    for (const m of unique) {
      const until = Number(cooldowns[m] || 0);
      if (until > now) cooling.push({ model: m, until });
      else ready.push(m);
    }
    cooling.sort((a, b) => a.until - b.until);
    return [...ready, ...cooling.map((c) => c.model)];
  }

  async function callGeminiWithRetry(primaryModel, parts, timeoutMs, maxRetries = MAX_RETRIES) {
    const chain = buildOrderedChain(primaryModel);
    let lastErr;

    for (let mIdx = 0; mIdx < chain.length; mIdx += 1) {
      const model = chain[mIdx];
      const tries = mIdx === 0 ? maxRetries : 0;
      for (let attempt = 0; attempt <= tries; attempt += 1) {
        try {
          const result = await postGeminiRaw(model, parts, timeoutMs);
          return { parsed: result, usedModel: model };
        } catch (err) {
          lastErr = err;
          if (err.status === 503 || err.status === 429 || err.status === 408 || err.status === 400 || err.status === 404 || err.status >= 500) {
            markCooldown(model, err.status);
          }
          if (attempt === tries) break;
        }
      }
      const canFallback =
        lastErr.status === 0 ||
        lastErr.status === 400 ||
        lastErr.status === 404 ||
        lastErr.status === 408 ||
        lastErr.status === 429 ||
        (lastErr.status >= 500 && lastErr.status < 600);
      if (!canFallback) break;
    }
    throw lastErr;
  }

  async function analyzeChunk(questions, model, detailedSingle = false, options = {}) {
    const imageParts = await buildImagePartsForQuestions(questions);
    const savedContext = loadCrossPageContext();

    const payloadQuestions = questions.map((q) => ({
      id: q.id,
      question: q.question,
      type: q.type,
      options: q.options,
      imagesAttached: q.imagesSent,
      imagesMissing: q.imagesFailed,
    }));

    const instructions = [
      'คุณเป็นผู้เชี่ยวชาญในการวิเคราะห์โจทย์และแบบฝึกหัดอย่างละเอียดแม่นยำ',
      'อ่านข้อความ/ตัวเลข/สูตร/กราฟในรูปภาพที่แนบมาตามป้าย [รูปโจทย์ของข้อ id=...] และ [รูปตัวเลือกที่ Y ของข้อ id=...]',
      'สำคัญ: ต้องคิดสั้นกระชับลงใน "steps" และตรวจคำตอบซ้ำก่อนเลือก "answerIndices" เสมอ',
      'ตอบกลับเป็น JSON array เท่านั้น ตามลำดับฟิลด์นี้:',
      '[{"id": number, "steps": string, "answerIndices": number[], "textAnswer": string, "confidence": "high"|"medium"|"low", "reason": string}]',
      'กติกา:',
      '- steps: เขียนสมการ/เหตุผลกระชับไม่เกิน 1-2 บรรทัด พร้อมตรวจคำตอบสั้นๆ',
      '- type "radio" หรือ "dropdown": ใส่ดัชนี 0-based ของตัวเลือกที่ตรงกับผลลัพธ์ใน steps เพียง 1 ค่า (ถ้าเป็น dropdown ให้ใส่ข้อความตัวเลือกนั้นใน textAnswer ด้วย)',
      '- type "checkbox": ใส่ดัชนี 0-based ของตัวเลือกที่ถูกทั้งหมดใน answerIndices',
      '- type "text": ใส่คำตอบที่ถูกต้องและกระชับใน textAnswer และให้ answerIndices เป็น []',
      '- confidence: "medium" สำหรับคำนวณหลายขั้น/รูปซับซ้อน, "low" เมื่อไม่แน่ใจ/ข้อมูลไม่ครบ, "high" เฉพาะเมื่อยืนยันชัดเจน',
      '- สำคัญมาก: ถ้าข้อไหนถามข้อมูลส่วนตัว/ข้อมูลเฉพาะของผู้กรอก (เช่น ชื่อ-สกุล, รหัส/เลขประจำตัว, เพศ, อายุ, ระดับชั้น, ห้อง, อีเมล, เบอร์โทร, วันเกิด) ให้ตอบ answerIndices เป็น [], textAnswer เป็น "", confidence เป็น "low", และ reason เป็น "ข้อมูลส่วนตัว — กรุณากรอก/เลือกเอง" ห้ามเดาหรือใส่ high เด็ดขาด',
      detailedSingle
        ? '- reason: สรุปวิธีคิดภาษาไทยชัดเจน 2 ประโยค'
        : '- reason: สรุปเหตุผลภาษาไทยสั้นๆ 1 ประโยค',
    ];

    if (savedContext.length > 0) {
      instructions.push('\nบริบท/บทความจากหน้าก่อนหน้า (ใช้ประกอบการตอบถ้าเกี่ยวข้อง):');
      instructions.push(savedContext.join('\n---\n'));
    }

    instructions.push('\nรายการคำถาม:\n' + JSON.stringify(payloadQuestions, null, 2));

    const parts = [{ text: instructions.join('\n') }, ...imageParts];
    const timeoutMs = options.timeoutMs ?? (imageParts.length > 0 ? 35000 : 25000);
    const maxRetries = options.maxRetries ?? MAX_RETRIES;
    const { parsed, usedModel } = await callGeminiWithRetry(model, parts, timeoutMs, maxRetries);
    if (!Array.isArray(parsed)) throw new Error('ผลลัพธ์ไม่ใช่ JSON array');
    return parsed.map((item) => ({ ...item, _model: usedModel }));
  }

  // --- DOM Interaction Helpers (NO Next/Submit!) ---
  function setNativeInputValue(inputEl, value) {
    const proto = inputEl.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(inputEl, value);
    else inputEl.value = value;
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    inputEl.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  async function selectDropdownOption(listboxEl, targetText, targetIdx) {
    try {
      listboxEl.click();
      await sleep(220);
      const visibleOptions = Array.from(document.querySelectorAll('div[role="option"]')).filter(
        (el) => el.offsetParent !== null
      );
      let match = visibleOptions.find((el) => {
        const val = (el.getAttribute('data-value') || el.innerText || '').trim();
        return val && targetText && val === targetText;
      });
      if (!match && Number.isInteger(targetIdx)) {
        const filtered = visibleOptions.filter((el) => {
          const val = (el.getAttribute('data-value') || el.innerText || '').trim();
          return val && val !== 'เลือก' && val !== 'Choose';
        });
        match = filtered[targetIdx];
      }
      if (match) {
        match.click();
        await sleep(120);
        return true;
      }
      // Close popup if not matched
      document.body.click();
      return false;
    } catch {
      return false;
    }
  }

  function normalizeConf(c) {
    const s = String(c || '').toLowerCase();
    if (s === 'high' || s === 'medium' || s === 'low') return s;
    return 'medium';
  }

  function clearQuestionMarks(q) {
    q.optionEls.forEach((el) => el.classList.remove('gfh-hl-high', 'gfh-hl-medium', 'gfh-hl-low'));
    if (q.textInput) q.textInput.classList.remove('gfh-hl-high', 'gfh-hl-medium', 'gfh-hl-low');
    if (q.listboxEl) q.listboxEl.classList.remove('gfh-hl-high', 'gfh-hl-medium', 'gfh-hl-low');
    const oldBadge = q.badgeHost?.querySelector(`.gfh-badge[data-q="${q.id}"]`);
    if (oldBadge) oldBadge.remove();
  }

  async function applyOneAnswer(q, ans, mode) {
    clearQuestionMarks(q);
    const indices = Array.isArray(ans.answerIndices) ? ans.answerIndices.map(Number) : [];
    const hasSelection = indices.length > 0 || Boolean(String(ans.textAnswer || '').trim());
    const conf = hasSelection ? normalizeConf(ans.confidence) : 'low';
    const hlClass = `gfh-hl-${conf}`;
    const reason = ans.reason || '';
    const shouldClick = mode === 'select';
    let chosenLabel = '';

    if (q.type === 'radio' && indices.length > 0) {
      const idx = indices[0];
      const target = q.optionEls[idx];
      if (target) {
        if (shouldClick && target.getAttribute('aria-checked') !== 'true') target.click();
        target.classList.add(hlClass);
        chosenLabel = q.options[idx] || `ตัวเลือก #${idx + 1}`;
      }
    } else if (q.type === 'checkbox') {
      const wanted = new Set(indices);
      const picked = [];
      q.optionEls.forEach((el, idx) => {
        const isChecked = el.getAttribute('aria-checked') === 'true';
        if (wanted.has(idx)) {
          if (shouldClick && !isChecked) el.click();
          el.classList.add(hlClass);
          picked.push(q.options[idx] || `#${idx + 1}`);
        } else if (shouldClick && isChecked) {
          el.click();
        }
      });
      chosenLabel = picked.join(', ') || '(ไม่ได้เลือก)';
    } else if (q.type === 'dropdown' && q.listboxEl) {
      const idx = indices[0];
      const label = (ans.textAnswer || q.options[idx] || '').trim();
      if (shouldClick && label) {
        await selectDropdownOption(q.listboxEl, label, idx);
      }
      q.listboxEl.classList.add(hlClass);
      chosenLabel = label || '(ไม่พบตัวเลือก)';
    } else if (q.type === 'text' && q.textInput && ans.textAnswer) {
      if (shouldClick) setNativeInputValue(q.textInput, String(ans.textAnswer));
      q.textInput.classList.add(hlClass);
      chosenLabel = String(ans.textAnswer);
    }

    const shortModel = (m) => String(m || '').replace(/^gemini-/i, '');

    // Add inline badge + recheck button
    const confLabel = conf === 'high' ? 'มั่นใจสูง' : conf === 'medium' ? 'ควรเช็ก' : 'ไม่มั่นใจ';
    const modelTag = shortModel(ans._model);
    const imgIcon =
      q.imagesFailed > 0
        ? `⚠ รูปขาด ${q.imagesFailed}`
        : q.imagesSent > 0
          ? `📷 ${q.imagesSent}`
          : '';
    const verifiedTag = ans._model === getVerifyModel() && getVerifyModel() !== getPrimaryModel() ? '✓ตรวจซ้ำ' : '';

    const badge = el('div', { className: `gfh-badge ${conf}`, 'data-q': String(q.id) });
    const recheckBtn = el('button', {
      className: 'gfh-recheck-btn',
      title: 'วิเคราะห์ข้อนี้ซ้ำด้วยโมเดลใหญ่',
      text: 'เช็กซ้ำ',
    });
    const textSpan = el('span', {}, [
      el('b', { text: `[${confLabel}${modelTag ? ' · ' + modelTag : ''}${verifiedTag ? ' ' + verifiedTag : ''}]` }),
      ` ${imgIcon ? imgIcon + ' | ' : ''}${reason}`,
    ]);
    badge.appendChild(textSpan);
    badge.appendChild(recheckBtn);

    recheckBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      recheckBtn.disabled = true;
      recheckBtn.textContent = 'กำลังเช็ก...';
      try {
        const resArr = await analyzeChunk([q], getVerifyModel(), true);
        if (resArr[0]) {
          lastResultsMap.set(q.id, resArr[0]);
          await applyOneAnswer(q, resArr[0], getMode());
          renderSummaryPanel();
        }
      } catch (err) {
        recheckBtn.disabled = false;
        recheckBtn.textContent = 'ลองใหม่';
        alert(`เช็กซ้ำไม่สำเร็จ: ${err.message}`);
      }
    };
    q.badgeHost.appendChild(badge);

    return { chosenLabel, conf };
  }

  function renderSummaryPanel() {
    let high = 0;
    let medium = 0;
    let low = 0;
    let imgs = 0;
    let firstRiskEl = null;
    const usedModels = new Set();
    const shortModel = (m) => String(m || '').replace(/^gemini-/i, '');

    const itemNodes = [];
    for (const q of lastQuestions) {
      const ans = lastResultsMap.get(q.id);
      if (!ans) continue;
      const indices = Array.isArray(ans.answerIndices) ? ans.answerIndices.map(Number) : [];
      const hasSelection = indices.length > 0 || Boolean(String(ans.textAnswer || '').trim());
      const conf = hasSelection ? normalizeConf(ans.confidence) : 'low';
      if (conf === 'high') high += 1;
      else if (conf === 'medium') {
        medium += 1;
        if (!firstRiskEl) firstRiskEl = q.badgeHost;
      } else {
        low += 1;
        if (!firstRiskEl) firstRiskEl = q.badgeHost;
      }
      imgs += q.imagesSent;
      if (ans._model) usedModels.add(shortModel(ans._model));

      const chosen =
        q.type === 'text'
          ? ans.textAnswer || ''
          : q.type === 'dropdown'
            ? ans.textAnswer || q.options[indices[0]] || ''
            : indices.map((i) => q.options[i] || `#${i + 1}`).join(', ');

      const dot = conf === 'high' ? '🟢' : conf === 'medium' ? '🟡' : '🔴';
      const mTag = ans._model ? ` (${shortModel(ans._model)})` : '';
      const titleText = `${dot} ข้อ ${q.id + 1}: ${q.question.slice(0, 56)}${q.question.length > 56 ? '...' : ''}${mTag}`;
      itemNodes.push(
        el('div', { className: 'gfh-item' }, [
          el('div', {
            className: 'gfh-q-title',
            text: titleText,
            onclick: () => {
              if (q.badgeHost) q.badgeHost.scrollIntoView({ behavior: 'smooth', block: 'center' });
            },
          }),
          el('div', { className: 'gfh-q-ans', text: `→ ${chosen || '(ไม่ได้เลือก)'}` }),
          q.imagesFailed > 0
            ? el('div', { className: 'gfh-q-warn', text: `⚠ ดึงรูปไม่ครบ ${q.imagesFailed} รูป` })
            : null,
          ans.reason ? el('div', { className: 'gfh-q-reason', text: ans.reason }) : null,
        ])
      );
    }

    const modelsLabel = usedModels.size > 0 ? Array.from(usedModels).join(', ') : '';
    const statsBar = el('div', { className: 'gfh-stats' }, [
      el('span', { className: 'gfh-pill high', text: `🟢 ${high}` }),
      el('span', { className: 'gfh-pill medium', text: `🟡 ${medium}` }),
      el('span', { className: 'gfh-pill low', text: `🔴 ${low}` }),
      imgs > 0 ? el('span', { className: 'gfh-pill img', text: `📷 ${imgs} รูป` }) : null,
      modelsLabel ? el('span', { className: 'gfh-pill img', text: `🤖 ${modelsLabel}` }) : null,
    ]);

    const toolbar = el('div', { className: 'gfh-toolbar' }, [
      medium + low > 0 && firstRiskEl
        ? el('button', {
            className: 'gfh-mini-btn warn',
            text: 'ไปข้อที่ควรเช็ก',
            onclick: () => firstRiskEl.scrollIntoView({ behavior: 'smooth', block: 'center' }),
          })
        : null,
      el('button', {
        className: 'gfh-mini-btn',
        text: 'ล้างไฮไลต์',
        onclick: () => {
          clearPreviousMarks();
          panel.classList.remove('open');
        },
      }),
    ]);

    const footerNote = el('div', {
      className: 'gfh-q-reason',
      style: { marginTop: '8px' },
      text: '* ตรวจทานให้ครบก่อนกด "ถัดไป" หรือ "ส่ง" เองนะครับ (แตะหัวข้อเพื่อเลื่อนไปข้อนั้นได้)',
    });

    showPanel(`สรุป ${lastQuestions.length} ข้อ (ยังไม่ส่ง)`, [statsBar, toolbar, ...itemNodes, footerNote]);
  }

  // --- Main Run Action ---
  runBtn.onclick = async () => {
    try {
      if (!getApiKey()) {
        showSettings();
        return;
      }

      const questions = extractQuestions();
      if (questions.length === 0) {
        showMessage(
          'ไม่พบคำถาม',
          'ไม่เจอคำถามในหน้านี้ครับ (ถ้ามีบทความอย่างเดียว ระบบจะจำบริบทไว้ให้หน้าถัดไป)'
        );
        const ctx = extractPageReadingContext();
        if (ctx) saveCrossPageContext(ctx);
        return;
      }

      const pageCtx = extractPageReadingContext();
      if (pageCtx) saveCrossPageContext(pageCtx);

      clearPreviousMarks();
      lastQuestions = questions;
      lastResultsMap = new Map();
      runBtn.disabled = true;

      const chunks = chunkQuestions(questions);
      const primaryModel = getPrimaryModel();
      const mode = getMode();
      let completedChunks = 0;
      let nextChunkIdx = 0;
      let firstFatalErr = null;

      async function processChunkWorker() {
        while (nextChunkIdx < chunks.length) {
          const myIdx = nextChunkIdx;
          nextChunkIdx += 1;
          const chunk = chunks[myIdx];
          try {
            const answers = await analyzeChunk(chunk, primaryModel, false);
            for (const a of answers) {
              const id = Number(a.id);
              lastResultsMap.set(id, a);
              const targetQ = questions.find((q) => q.id === id);
              if (targetQ) await applyOneAnswer(targetQ, a, mode);
            }
            completedChunks += 1;
            runBtn.textContent = `เสร็จ ${completedChunks}/${chunks.length}...`;
            renderSummaryPanel();
          } catch (err) {
            if (!firstFatalErr) firstFatalErr = err;
            completedChunks += 1;
          }
        }
      }

      runBtn.textContent = chunks.length > 1 ? `กำลังคิด 0/${chunks.length}...` : 'กำลังคิด...';
      const workerCount = Math.min(MAX_PARALLEL_CHUNKS, chunks.length);
      const workers = [];
      for (let w = 0; w < workerCount; w += 1) {
        workers.push(processChunkWorker());
      }
      await Promise.all(workers);

      if (lastResultsMap.size === 0 && firstFatalErr) {
        throw firstFatalErr;
      }
      renderSummaryPanel();

      if (getAutoVerify() && getVerifyModel() !== primaryModel) {
        const lowQs = questions.filter((q) => {
          const a = lastResultsMap.get(q.id);
          return a && normalizeConf(a.confidence) === 'low';
        });
        if (lowQs.length > 0) {
          const vChunks = chunkQuestions(lowQs);
          for (let i = 0; i < vChunks.length; i += 1) {
            runBtn.textContent = vChunks.length > 1
              ? `ตรวจซ้ำ ${i + 1}/${vChunks.length}...`
              : `ตรวจซ้ำ ${lowQs.length} ข้อ...`;
            try {
              const verified = await analyzeChunk(vChunks[i], getVerifyModel(), true, {
                maxRetries: 0,
                timeoutMs: 25000,
              });
              for (const a of verified) {
                const id = Number(a.id);
                lastResultsMap.set(id, a);
                const targetQ = questions.find((q) => q.id === id);
                if (targetQ) await applyOneAnswer(targetQ, a, mode);
              }
              renderSummaryPanel();
            } catch {
              // Keep primary answer if verify pass fails/times out
            }
          }
        }
      }
    } catch (err) {
      showMessage('เกิดข้อผิดพลาด', String(err?.message || err), 'gfh-q-warn');
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = 'AI หน้านี้';
    }
  };
  } catch (err) {
    console.error('[GFH startup error]', err);
    alert('GFH Error: ' + (err && err.message ? err.message : err));
  }
})();
