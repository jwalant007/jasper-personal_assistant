/**
 * J.A.S.P.E.R. OS — Sprint 03 Parts 04 & 05: Browser Automation & Form Workflows
 *
 * Security & honesty invariants:
 *   - Strict domain allowlist + SSRF/private-IP/metadata blocking (reuses securityPolicy)
 *   - Follows redirects safely with per-hop domain re-validation (detects suspicious redirects)
 *   - Extracts accessible text, links, inputs, dropdowns, and buttons WITHOUT ever reading
 *     cookies, passwords, session tokens, or bypassing CAPTCHA/auth/paywalls
 *   - All extracted webpage text is tagged UNTRUSTED_EXTERNAL_DATA (never executed as instructions)
 *   - Sensitive forms (payments, bookings, account changes, messages) always require preview + HIGH approval
 *   - Honestly reports GUI/JS headless browser engine availability
 */
'use strict';

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { validateBrowserUrl, sanitizePromptInjection } = require('../securityPolicy');

const tabsByUser = new Map(); // ownerId -> Map(tabId -> tab)
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

function getUserTabs(ownerId) {
  const key = String(ownerId || '').trim().toLowerCase();
  if (!tabsByUser.has(key)) tabsByUser.set(key, new Map());
  return tabsByUser.get(key);
}

function getBrowserEngineStatus() {
  let puppeteerAvailable = false;
  try {
    require.resolve('puppeteer');
    puppeteerAvailable = true;
  } catch {}
  return {
    httpFetchEngine: true,
    headlessGuiInstalled: puppeteerAvailable,
    mode: puppeteerAvailable ? 'http_and_optional_puppeteer' : 'http_accessible_reader',
    captchaBypass: false,
    authBypass: false,
    cookieExtraction: false,
    note: puppeteerAvailable
      ? 'Accessible HTTP reader active. Full JS-rendered browser automation uses explicit opt-in session control.'
      : 'Accessible HTTP reader active (zero extra binaries). Full interactive JS browser automation requires Playwright/Puppeteer install.'
  };
}

function fetchSafeHtml(rawUrl, { timeoutMs = 10000, redirectCount = 0 } = {}) {
  const check = validateBrowserUrl(rawUrl, { action: 'browser:navigate' });
  if (!check.ok) return Promise.resolve(check);

  return new Promise((resolve) => {
    const u = new URL(check.url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': 'JASPER-OS-BrowserAutomation/3.0 (Accessible Reader)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9'
      },
      timeout: timeoutMs
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        if (redirectCount >= MAX_REDIRECTS) {
          return resolve({ ok: false, error_code: 'TOO_MANY_REDIRECTS', error: 'Exceeded maximum safe redirect hops (3).' });
        }
        let nextUrl;
        try { nextUrl = new URL(res.headers.location, check.url).toString(); } catch {
          return resolve({ ok: false, error_code: 'INVALID_REDIRECT', error: 'Suspicious malformed redirect target.' });
        }
        const hopCheck = validateBrowserUrl(nextUrl, { action: 'browser:navigate' });
        if (!hopCheck.ok) {
          return resolve({
            ok: false,
            error_code: 'SUSPICIOUS_REDIRECT_BLOCKED',
            error: `Blocked redirect from "${u.hostname}" to restricted target: ${hopCheck.error}`
          });
        }
        res.resume();
        return resolve(fetchSafeHtml(nextUrl, { timeoutMs, redirectCount: redirectCount + 1 }));
      }

      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return resolve({ ok: false, error_code: `HTTP_${res.statusCode}`, error: `Website returned HTTP ${res.statusCode}.` });
      }

      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total <= MAX_HTML_BYTES) chunks.push(c);
        else req.destroy();
      });
      res.on('end', () => {
        const html = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: true, url: check.url, host: check.host, statusCode: res.statusCode, html, truncated: total > MAX_HTML_BYTES });
      });
      res.on('close', () => {
        if (total > MAX_HTML_BYTES) {
          const html = Buffer.concat(chunks).toString('utf8');
          resolve({ ok: true, url: check.url, host: check.host, statusCode: res.statusCode, html, truncated: true });
        }
      });
    });

    req.on('timeout', () => req.destroy(Object.assign(new Error(`Navigation timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' })));
    req.on('error', (err) => resolve({ ok: false, error_code: err.code || 'NAVIGATION_FAILED', error: err.message }));
    req.end();
  });
}

function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPageDetails(html, baseUrl) {
  const titleMatch = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 160) : '';
  const hasCaptcha = /\b(recaptcha|hcaptcha|cf-turnstile|verify you are human)\b/i.test(html || '');

  // Extract accessible links (never javascript:)
  const links = [];
  const linkRx = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lm;
  while ((lm = linkRx.exec(html || '')) && links.length < 25) {
    try {
      const resolved = new URL(lm[1], baseUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
        links.push({ url: resolved.toString(), label: stripTags(lm[2]).slice(0, 80) || resolved.hostname });
      }
    } catch {}
  }

  // Part 05: Extract form structure (NEVER reads prefilled password values!)
  const forms = [];
  const formRx = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm;
  while ((fm = formRx.exec(html || '')) && forms.length < 8) {
    const attrs = fm[1];
    const body = fm[2];
    const actionMatch = attrs.match(/action=["']([^"']*)["']/i);
    const methodMatch = attrs.match(/method=["']([^"']*)["']/i);
    const fields = [];
    const inputRx = /<(input|select|textarea)\b([^>]*)>/gi;
    let im;
    while ((im = inputRx.exec(body)) && fields.length < 20) {
      const tag = im[1].toLowerCase();
      const ia = im[2];
      const nameM = ia.match(/name=["']([^"']+)["']/i);
      const typeM = ia.match(/type=["']([^"']+)["']/i);
      const reqM = /\brequired\b/i.test(ia);
      const fieldType = typeM ? typeM[1].toLowerCase() : tag;
      if (fieldType === 'hidden' || fieldType === 'csrf') continue;
      fields.push({
        tag,
        name: nameM ? nameM[1] : null,
        type: fieldType,
        required: reqM,
        sensitive: /password|card|cvv|ssn|pan|otp|pin|bank/i.test(`${nameM?.[1] || ''} ${fieldType}`)
      });
    }
    const buttons = [];
    const btnRx = /<button\b[^>]*>([\s\S]*?)<\/button>/gi;
    let bm;
    while ((bm = btnRx.exec(body)) && buttons.length < 6) {
      buttons.push(stripTags(bm[1]).slice(0, 60));
    }
    forms.push({
      action: actionMatch ? actionMatch[1] : '',
      method: (methodMatch ? methodMatch[1] : 'GET').toUpperCase(),
      fields,
      buttons,
      containsSensitiveFields: fields.some(f => f.sensitive)
    });
  }

  const rawText = stripTags(html).slice(0, 6000);
  const inj = sanitizePromptInjection(rawText);

  return {
    title,
    hasCaptcha,
    text: inj.text,
    promptInjectionWarning: inj.promptInjectionWarning,
    trustLevel: inj.trustLevel,
    links,
    forms
  };
}

async function navigate({ ownerId, url, tabId = null } = {}, deps = {}) {
  const fetchFn = deps.fetchSafeHtml || fetchSafeHtml;
  const page = await fetchFn(url);
  if (!page.ok) return page;

  const extracted = extractPageDetails(page.html, page.url);
  if (extracted.hasCaptcha) {
    return {
      ok: false,
      error_code: 'CAPTCHA_DETECTED',
      error: 'Page contains a CAPTCHA or anti-bot verification gate. JASPER never bypasses CAPTCHAs — please complete it directly in your browser.',
      url: page.url
    };
  }

  const tabs = getUserTabs(ownerId);
  const id = tabId && tabs.has(tabId) ? tabId : `tab_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const tab = {
    tabId: id,
    url: page.url,
    host: page.host,
    title: extracted.title,
    updatedAt: new Date().toISOString()
  };
  tabs.set(id, tab);

  return {
    ok: true,
    tab,
    statusCode: page.statusCode,
    truncated: Boolean(page.truncated),
    ...extracted
  };
}

function listTabs({ ownerId } = {}) {
  return [...getUserTabs(ownerId).values()];
}

function closeTab({ ownerId, tabId } = {}) {
  const tabs = getUserTabs(ownerId);
  if (!tabs.has(tabId)) return { ok: false, statusCode: 404, error: 'Tab not found.' };
  tabs.delete(tabId);
  return { ok: true, closedTabId: tabId };
}

function previewFormWorkflow({ url, fields = {}, formAction = '', method = 'POST' } = {}) {
  const urlCheck = validateBrowserUrl(url, { action: 'browser:fill_preview' });
  if (!urlCheck.ok) return urlCheck;

  const safeFields = {};
  const validationErrors = [];
  let sensitiveDetected = urlCheck.isSensitive;

  for (const [k, v] of Object.entries(fields && typeof fields === 'object' ? fields : {})) {
    if (/password|card|cvv|ssn|otp|pin|token|cookie|secret/i.test(k)) {
      sensitiveDetected = true;
      safeFields[k] = '[REDACTED — NEVER STORED]';
      validationErrors.push(`Sensitive field "${k}" must be entered manually by the user.`);
    } else {
      safeFields[k] = String(v ?? '').slice(0, 500);
      if (!String(v ?? '').trim()) validationErrors.push(`Field "${k}" is empty.`);
    }
  }

  const looksFinancial = /\b(pay|checkout|purchase|buy|order|book|transfer|billing)\b/i.test(`${url} ${formAction}`);
  if (looksFinancial) sensitiveDetected = true;

  return {
    ok: true,
    previewOnly: true,
    url: urlCheck.url,
    formAction: String(formAction || '').slice(0, 200),
    method: String(method || 'POST').toUpperCase(),
    fieldsPreview: safeFields,
    validationErrors,
    requiresHighRiskApproval: true,
    sensitiveDetected,
    autoSubmitAllowed: false,
    note: looksFinancial
      ? 'Financial/payment/booking form detected. Automatic submission is strictly prohibited.'
      : 'Review all values carefully before granting HIGH-risk approval to submit.'
  };
}

function submitFormGuard({ url, permissionVerified = false, isFinancial = false } = {}) {
  if (isFinancial || /\b(pay|checkout|purchase|buy|billing|bank|transfer)\b/i.test(String(url || ''))) {
    return {
      ok: false,
      error_code: 'FINANCIAL_AUTO_SUBMIT_BLOCKED',
      error: 'Automatic submission of financial or payment transactions is strictly prohibited.'
    };
  }
  const urlCheck = validateBrowserUrl(url, { action: 'browser:submit_form' });
  if (!urlCheck.ok) return urlCheck;
  if (!permissionVerified) {
    return {
      ok: false,
      error_code: 'PERMISSION_REQUIRED',
      error: 'Explicit HIGH-risk user confirmation is required before submitting any web form.'
    };
  }
  return {
    ok: false,
    error_code: 'GUI_ENGINE_REQUIRED',
    error: 'Approval validated, but no live interactive headless browser engine (Playwright/Puppeteer) is attached for DOM submission. Complete submission in your visible browser.'
  };
}

async function searchApprovedWeb(query, deps = {}) {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) return { ok: false, error_code: 'EMPTY_QUERY', error: 'Search query is required.' };
  const target = `https://duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
  return navigate({ ownerId: deps.ownerId || 'system', url: target }, deps);
}

module.exports = {
  getBrowserEngineStatus,
  fetchSafeHtml,
  extractPageDetails,
  navigate,
  listTabs,
  closeTab,
  previewFormWorkflow,
  submitFormGuard,
  searchApprovedWeb
};
