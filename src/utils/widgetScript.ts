export interface WidgetScriptDefaults {
  brandName: string;
  agentName: string;
  studioOrigin: string;
}

/**
 * Generates a self-contained, Shadow-DOM floating chat widget script served at GET /widget.js.
 * Security invariants:
 * - Never writes session tokens to localStorage/sessionStorage (kept strictly in JS closure memory).
 * - Never injects untrusted text via innerHTML (uses document.createElement + textContent only).
 * - Validates all media URLs to ensure they resolve only to /api/whatsapp/media/* on the studio origin.
 */
export function buildEmbeddableWidgetScript(defaults: WidgetScriptDefaults): string {
  const safeDefaultsJson = JSON.stringify({
    brandName: defaults.brandName || 'University-Tutors',
    agentName: defaults.agentName || 'Sara',
    studioOrigin: defaults.studioOrigin || '',
  });

  return `(function () {
  if (window.__UT_COORDINATOR_WIDGET_MOUNTED__) return;
  window.__UT_COORDINATOR_WIDGET_MOUNTED__ = true;

  var DEFAULTS = ${safeDefaultsJson};
  var scriptEl = document.currentScript;

  function resolveStudioOrigin() {
    var attr = scriptEl && scriptEl.getAttribute('data-studio-url');
    if (attr && /^https?:\\/\\//i.test(attr.trim())) {
      return attr.trim().replace(/\\/+$/, '');
    }
    if (scriptEl && scriptEl.src) {
      try {
        return new URL(scriptEl.src, window.location.href).origin;
      } catch (_) {}
    }
    if (DEFAULTS.studioOrigin && /^https?:\\/\\//i.test(DEFAULTS.studioOrigin)) {
      return DEFAULTS.studioOrigin.replace(/\\/+$/, '');
    }
    return window.location.origin;
  }

  var STUDIO_ORIGIN = resolveStudioOrigin();
  var BRAND_NAME = (scriptEl && scriptEl.getAttribute('data-brand')) || DEFAULTS.brandName || 'University-Tutors';
  var AGENT_NAME = (scriptEl && scriptEl.getAttribute('data-agent')) || DEFAULTS.agentName || 'Sara';

  var DISPOSABLE_DOMAINS = [
    'mailinator.com', 'mailinator.net', 'mailinator.org',
    'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempail.com', 'tempmailo.com',
    '10minutemail.com', '10minutemail.net', '10minmail.com',
    'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz', 'guerrillamailblock.com',
    'sharklasers.com', 'grr.la', 'pokemail.net', 'spam4.me',
    'yopmail.com', 'yopmail.fr', 'yopmail.net', 'cool.fr.nf', 'jetable.fr.nf', 'courriel.fr.nf',
    'trashmail.com', 'trashmail.net', 'trashmail.org', 'trashmail.me',
    'throwawaymail.com', 'getnada.com', 'nada.email', 'maildrop.cc',
    'dispostable.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com',
    'emailondeck.com', 'burnermail.io', 'inboxkitten.com', 'harakirimail.com',
    'mailnesia.com', 'mytemp.email', 'tmpmail.org', 'tmpmail.net',
    'crazymailing.com', 'discard.email', 'spamgourmet.com', 'anonbox.net',
    'incognitomail.org', 'mailexpire.com', 'mailcatch.com', 'moakt.com',
    'fakemailgenerator.com', 'armyspy.com', 'cuvox.de', 'dayrep.com',
    'einrot.com', 'fleckens.hu', 'gustr.com', 'jourrapide.com', 'rhyta.com',
    'superrito.com', 'teleworm.us', 'dropmail.me', 'mail-temporaire.fr',
    'tempinbox.com', '33mail.com', 'spambox.us', 'binkmail.com', 'bobmail.info',
    'chammy.info', 'devnullmail.com', 'letthemeatspam.com', 'lookugly.com',
    'meltmail.com', 'safetymail.info', 'sendspamhere.com', 'sogetthis.com',
    'soodonims.com', 'thisisnotmyrealemail.com', 'tradermail.info',
    'wegwerfmail.de', 'wegwerfmail.net', 'wegwerfmail.org'
  ];

  var PLACEHOLDER_DOMAINS = {
    'example.com': 1, 'example.org': 1, 'example.net': 1, 'example.edu': 1,
    'test.com': 1, 'test.org': 1, 'test.net': 1,
    'fake.com': 1, 'fake.org': 1, 'fakeemail.com': 1,
    'asdf.com': 1, 'qwerty.com': 1, 'abc.com': 1, '123.com': 1,
    'aaa.com': 1, 'zzz.com': 1, 'none.com': 1, 'null.com': 1,
    'noemail.com': 1, 'nomail.com': 1, 'invalid.com': 1,
    'sample.com': 1, 'demo.com': 1, 'localhost': 1, 'localhost.localdomain': 1
  };

  var RESERVED_TLDS = {
    'test': 1, 'invalid': 1, 'local': 1, 'localhost': 1,
    'example': 1, 'arpa': 1, 'lan': 1, 'home': 1
  };

  var FAKE_LOCALS = {
    'test': 1, 'testing': 1, 'fake': 1, 'asdf': 1, 'fdsa': 1,
    'qwerty': 1, 'zxcv': 1, 'noemail': 1, 'no-email': 1, 'none': 1,
    'null': 1, 'nil': 1, 'na': 1, 'noreply': 1, 'no-reply': 1,
    'dummy': 1, 'sample': 1, 'demo': 1, 'aaa': 1, 'aaaa': 1,
    'abc': 1, 'abcd': 1, '123': 1, '1234': 1, '12345': 1, '123456': 1,
    'xxx': 1, 'xyz': 1, 'foo': 1, 'bar': 1, 'foobar': 1,
    'spam': 1, 'trash': 1, 'junk': 1
  };

  var CONSUMER_WEBMAIL = {
    'gmail.com': 1, 'yahoo.com': 1, 'hotmail.com': 1, 'outlook.com': 1,
    'live.com': 1, 'icloud.com': 1, 'aol.com': 1, 'proton.me': 1, 'protonmail.com': 1
  };

  var TYPO_DOMAINS = {
    'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com',
    'gmaill.com': 'gmail.com', 'gmali.com': 'gmail.com', 'gamil.com': 'gmail.com',
    'gnail.com': 'gmail.com', 'gmeil.com': 'gmail.com', 'gimail.com': 'gmail.com',
    'gmail.con': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.cm': 'gmail.com',
    'gmail.om': 'gmail.com', 'gmail.cim': 'gmail.com', 'gmail.vom': 'gmail.com',
    'gmail.xom': 'gmail.com', 'gmail.ocm': 'gmail.com',
    'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yhoo.com': 'yahoo.com',
    'yaoo.com': 'yahoo.com', 'yahho.com': 'yahoo.com', 'yahool.com': 'yahoo.com',
    'yhaoo.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'yahoo.cm': 'yahoo.com', 'yahoo.om': 'yahoo.com',
    'hotmal.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmial.com': 'hotmail.com',
    'hotamil.com': 'hotmail.com', 'hotmaill.com': 'hotmail.com', 'homail.com': 'hotmail.com',
    'htmail.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'hotmail.cm': 'hotmail.com', 'hotmail.om': 'hotmail.com',
    'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outloook.com': 'outlook.com',
    'outllok.com': 'outlook.com', 'otlook.com': 'outlook.com', 'oulook.com': 'outlook.com',
    'outlook.con': 'outlook.com', 'outlook.cm': 'outlook.com', 'outlook.om': 'outlook.com',
    'iclod.com': 'icloud.com', 'icoud.com': 'icloud.com', 'icluod.com': 'icloud.com',
    'icloud.con': 'icloud.com', 'icloud.cm': 'icloud.com',
    'protonmal.com': 'protonmail.com', 'protonmai.com': 'protonmail.com', 'protonmail.con': 'protonmail.com',
    'live.con': 'live.com', 'live.cm': 'live.com',
    'aol.con': 'aol.com', 'aol.cm': 'aol.com'
  };

  function isDisposableDomain(domain) {
    for (var i = 0; i < DISPOSABLE_DOMAINS.length; i++) {
      var d = DISPOSABLE_DOMAINS[i];
      if (domain === d || domain.slice(-(d.length + 1)) === '.' + d) {
        return true;
      }
    }
    return false;
  }

  function getTypoSuggestion(local, domain) {
    if (TYPO_DOMAINS[domain]) {
      return local + '@' + TYPO_DOMAINS[domain];
    }
    var badSuffixes = ['.con', '.cim', '.vom', '.xom', '.ocm'];
    for (var i = 0; i < badSuffixes.length; i++) {
      var suf = badSuffixes[i];
      if (domain.length > suf.length + 1 && domain.slice(-suf.length) === suf) {
        return local + '@' + domain.slice(0, -suf.length) + '.com';
      }
    }
    return null;
  }

  function validateEmailLocally(raw) {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { ok: false, error: 'Please enter your email address so our coordinator can follow up.' };
    }
    var email = raw.trim().toLowerCase();
    if (email.length > 254) {
      return { ok: false, error: 'Please enter a valid email address (for example, name@domain.com).' };
    }
    var atIdx = email.indexOf('@');
    if (atIdx <= 0 || atIdx !== email.lastIndexOf('@')) {
      return { ok: false, error: 'Please enter a valid email address (for example, name@domain.com).' };
    }
    var local = email.slice(0, atIdx);
    var domain = email.slice(atIdx + 1);
    if (
      local.length > 64 ||
      local.charAt(0) === '.' ||
      local.charAt(local.length - 1) === '.' ||
      local.indexOf('..') !== -1 ||
      !/^[a-z0-9.!#$%&'*+\\/=?^_\`{|}~-]+$/.test(local)
    ) {
      return { ok: false, error: 'Please enter a valid email address (for example, name@domain.com).' };
    }
    if (
      !domain ||
      domain.length > 253 ||
      domain.indexOf('.') === -1 ||
      domain.indexOf('..') !== -1 ||
      domain.charAt(0) === '.' ||
      domain.charAt(domain.length - 1) === '.'
    ) {
      return { ok: false, error: 'Please enter a valid email address (for example, name@domain.com).' };
    }
    var labels = domain.split('.');
    var tld = labels[labels.length - 1];
    for (var i = 0; i < labels.length; i++) {
      var lbl = labels[i];
      if (
        !lbl ||
        lbl.length > 63 ||
        !/^[a-z0-9-]+$/.test(lbl) ||
        lbl.charAt(0) === '-' ||
        lbl.charAt(lbl.length - 1) === '-'
      ) {
        return { ok: false, error: 'Please enter a valid email address (for example, name@domain.com).' };
      }
    }
    if (!/^[a-z]{2,24}$/.test(tld) && !/^xn--[a-z0-9]{2,59}$/.test(tld)) {
      return { ok: false, error: 'Please enter a valid email address (for example, name@domain.com).' };
    }

    if (RESERVED_TLDS[tld] || PLACEHOLDER_DOMAINS[domain]) {
      return { ok: false, error: 'Please use a real personal or university email address (not a placeholder).' };
    }

    var primaryLabel = labels[0];
    var sameFakeLocal = { test: 1, fake: 1, asdf: 1, demo: 1, admin: 1, user: 1, abc: 1, xyz: 1, '123': 1, sample: 1, example: 1 };
    if (
      (local === primaryLabel && sameFakeLocal[local]) ||
      (FAKE_LOCALS[local] && CONSUMER_WEBMAIL[domain]) ||
      /^(.)\\1{2,}$/.test(primaryLabel)
    ) {
      return { ok: false, error: 'Please use your real email address so our coordinator can send your quote.' };
    }

    if (isDisposableDomain(domain)) {
      return { ok: false, error: 'Temporary or disposable email addresses are not supported. Please use a permanent email.' };
    }

    var suggestion = getTypoSuggestion(local, domain);
    if (suggestion) {
      return {
        ok: false,
        suggestion: suggestion,
        error: 'Did you mean ' + suggestion + '? Please check your email spelling.'
      };
    }

    return { ok: true, email: email };
  }

  function isValidEmail(val) {
    return validateEmailLocally(val).ok;
  }

  // In-memory session state (no tokens stored in localStorage/sessionStorage)
  var sessionId = null;
  var sessionToken = null;
  var isOpen = false;
  var isSending = false;
  var isStartingSession = false;
  var pollTimer = null;
  var renderedMessages = [];
  var pendingFile = null;
  var visitorInfo = { name: '', email: '', phone: '' };
  var prefilledDraftEmail = '';
  var prefillValidationError = null;
  var hasPrefilledValidEmail = false;

  try {
    var prefill = window.UniversityTutorsChatUser;
    if (prefill && typeof prefill === 'object') {
      if (typeof prefill.name === 'string') visitorInfo.name = prefill.name.trim().slice(0, 80);
      if (typeof prefill.email === 'string') {
        var trimmedEmail = prefill.email.trim().slice(0, 254).toLowerCase();
        var prefillCheck = validateEmailLocally(trimmedEmail);
        if (prefillCheck.ok) {
          visitorInfo.email = prefillCheck.email;
          prefilledDraftEmail = prefillCheck.email;
          hasPrefilledValidEmail = true;
        } else if (trimmedEmail) {
          prefilledDraftEmail = trimmedEmail;
          prefillValidationError = prefillCheck;
        }
      }
      if (typeof prefill.phone === 'string') visitorInfo.phone = prefill.phone.trim().slice(0, 30);
    }
  } catch (_) {}

  var host = document.createElement('div');
  host.id = 'ut-coordinator-chat-widget';
  host.style.position = 'fixed';
  host.style.bottom = '20px';
  host.style.right = '20px';
  host.style.zIndex = '2147483000';
  host.style.fontFamily = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  var shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

  var style = document.createElement('style');
  style.textContent = [
    '*, *::before, *::after { box-sizing: border-box; }',
    '.ut-wrap { display: flex; flex-direction: column; align-items: flex-end; gap: 12px; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0F172A; }',
    '.ut-launcher { display: inline-flex; align-items: center; gap: 10px; height: 54px; padding: 0 20px 0 11px; border: none; border-radius: 999px; background: linear-gradient(135deg, #075E54 0%, #0B7A6C 100%); color: #FFFFFF; font-size: 14px; font-weight: 600; cursor: pointer; box-shadow: 0 10px 28px rgba(7, 94, 84, 0.34); transition: transform 0.16s ease, box-shadow 0.16s ease, filter 0.16s ease; }',
    '.ut-launcher:hover { filter: brightness(1.06); transform: translateY(-1px); box-shadow: 0 12px 32px rgba(7, 94, 84, 0.42); }',
    '.ut-launcher-icon-wrap { position: relative; width: 34px; height: 34px; border-radius: 999px; background: rgba(255, 255, 255, 0.16); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }',
    '.ut-launcher-icon { width: 19px; height: 19px; display: block; }',
    '.ut-launcher-dot { position: absolute; top: 0; right: 0; width: 10px; height: 10px; border-radius: 999px; background: #25D366; border: 2px solid #08685D; box-shadow: 0 0 0 2px rgba(37, 211, 102, 0.25); }',
    '.ut-panel { width: 370px; max-width: calc(100vw - 24px); height: 540px; max-height: calc(100vh - 96px); background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; box-shadow: 0 18px 48px rgba(15, 23, 42, 0.22); display: none; flex-direction: column; overflow: hidden; }',
    '.ut-panel.open { display: flex; }',
    '.ut-header { background: #075E54; color: #FFFFFF; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0; }',
    '.ut-title { font-size: 15px; font-weight: 700; margin: 0; line-height: 1.2; }',
    '.ut-sub { font-size: 11px; opacity: 0.88; margin: 2px 0 0; }',
    '.ut-close { background: rgba(255,255,255,0.14); border: none; color: #FFFFFF; width: 32px; height: 32px; border-radius: 8px; cursor: pointer; font-size: 18px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; }',
    '.ut-close:hover { background: rgba(255,255,255,0.24); }',
    '.ut-identity { background: #F8FAFC; border-bottom: 1px solid #E2E8F0; padding: 7px 14px; font-size: 11px; color: #475569; display: none; align-items: center; justify-content: space-between; gap: 8px; flex-shrink: 0; }',
    '.ut-identity.show { display: flex; }',
    '.ut-identity-email { font-weight: 600; color: #0F172A; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.ut-gate { flex: 1; overflow-y: auto; padding: 18px 16px; background: #F8FAFC; display: none; flex-direction: column; justify-content: center; gap: 14px; }',
    '.ut-gate.show { display: flex; }',
    '.ut-gate-card { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }',
    '.ut-gate-title { margin: 0; font-size: 15px; font-weight: 700; color: #0F172A; }',
    '.ut-gate-note { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600; color: #065F46; background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 8px; padding: 7px 10px; line-height: 1.35; }',
    '.ut-gate-note-dot { width: 7px; height: 7px; border-radius: 999px; background: #10B981; flex-shrink: 0; }',
    '.ut-gate-desc { margin: 0; font-size: 12px; line-height: 1.5; color: #475569; }',
    '.ut-field { display: flex; flex-direction: column; gap: 4px; }',
    '.ut-label { font-size: 11px; font-weight: 600; color: #334155; }',
    '.ut-gate input { width: 100%; min-width: 0; font-size: 16px; padding: 9px 11px; border: 1px solid #CBD5E1; border-radius: 10px; background: #FFFFFF; color: #0F172A; outline: none; }',
    '.ut-gate input:focus { border-color: #075E54; }',
    '.ut-gate-error { display: none; font-size: 12px; color: #B91C1C; background: #FEF2F2; border: 1px solid #FECACA; border-radius: 8px; padding: 8px 10px; line-height: 1.45; }',
    '.ut-gate-error.show { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }',
    '.ut-gate-fix-btn { background: #FFFFFF; color: #075E54; border: 1px solid #075E54; border-radius: 6px; padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer; }',
    '.ut-gate-fix-btn:hover { background: #ECFDF5; }',
    '.ut-gate-btn { width: 100%; min-height: 44px; border: none; border-radius: 10px; background: #075E54; color: #FFFFFF; font-size: 14px; font-weight: 600; cursor: pointer; }',
    '.ut-gate-btn:hover { background: #064E46; }',
    '.ut-gate-btn:disabled { opacity: 0.55; cursor: not-allowed; }',
    '.ut-messages { flex: 1; overflow-y: auto; padding: 14px; background: #EFEAE2; display: none; flex-direction: column; gap: 10px; }',
    '.ut-messages.show { display: flex; }',
    '.ut-row { display: flex; }',
    '.ut-row.user { justify-content: flex-end; }',
    '.ut-row.agent { justify-content: flex-start; }',
    '.ut-bubble { max-width: 82%; padding: 9px 12px; border-radius: 12px; font-size: 13px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; border: 1px solid transparent; }',
    '.ut-row.user .ut-bubble { background: #D9FDD3; border-color: #BDE6B6; border-top-right-radius: 4px; color: #0F172A; }',
    '.ut-row.agent .ut-bubble { background: #FFFFFF; border-color: #E2E8F0; border-top-left-radius: 4px; color: #0F172A; }',
    '.ut-sender { font-size: 10px; font-weight: 700; color: #075E54; margin-bottom: 3px; }',
    '.ut-time { font-size: 10px; color: #64748B; text-align: right; margin-top: 4px; }',
    '.ut-img { display: block; max-width: 100%; max-height: 200px; border-radius: 8px; margin-bottom: 6px; border: 1px solid #E2E8F0; object-fit: cover; }',
    '.ut-video { display: block; max-width: 100%; max-height: 220px; border-radius: 8px; margin-bottom: 6px; background: #000000; }',
    '.ut-audio { display: block; width: 220px; max-width: 100%; height: 34px; margin-bottom: 6px; }',
    '.ut-file-link { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #075E54; text-decoration: underline; margin-bottom: 4px; font-weight: 500; }',
    '.ut-typing { font-size: 12px; color: #475569; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 8px 12px; align-self: flex-start; }',
    '.ut-error { font-size: 11px; color: #B91C1C; background: #FEF2F2; border-top: 1px solid #FECACA; padding: 6px 12px; display: none; }',
    '.ut-attach-bar { display: none; align-items: center; justify-content: space-between; gap: 8px; background: #ECFDF5; border-top: 1px solid #A7F3D0; padding: 6px 12px; font-size: 11px; color: #065F46; }',
    '.ut-attach-bar.show { display: flex; }',
    '.ut-attach-clear { background: none; border: none; color: #065F46; cursor: pointer; font-weight: 700; font-size: 13px; }',
    '.ut-form { display: none; align-items: center; gap: 8px; padding: 10px 12px; background: #F0F2F5; border-top: 1px solid #E2E8F0; flex-shrink: 0; }',
    '.ut-form.show { display: flex; }',
    '.ut-attach-btn { width: 38px; height: 38px; border-radius: 8px; border: 1px solid #CBD5E1; background: #FFFFFF; color: #334155; cursor: pointer; font-size: 16px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }',
    '.ut-attach-btn:hover { background: #F8FAFC; }',
    '.ut-input { flex: 1; min-width: 0; height: 38px; padding: 0 12px; border: 1px solid #CBD5E1; border-radius: 8px; font-size: 16px; background: #FFFFFF; color: #0F172A; outline: none; }',
    '.ut-input:focus { border-color: #075E54; }',
    '.ut-send { height: 38px; padding: 0 14px; border: none; border-radius: 8px; background: #075E54; color: #FFFFFF; font-size: 13px; font-weight: 600; cursor: pointer; flex-shrink: 0; }',
    '.ut-send:hover { background: #064E46; }',
    '.ut-send:disabled { opacity: 0.45; cursor: not-allowed; }',
    '@media (min-width: 640px) { .ut-gate input { font-size: 13px; } .ut-input { font-size: 13px; } }',
    '@media (max-width: 480px) { .ut-panel { width: calc(100vw - 24px); height: calc(100vh - 104px); } }',
  ].join('\\n');
  shadow.appendChild(style);

  var wrap = document.createElement('div');
  wrap.className = 'ut-wrap';

  var panel = document.createElement('div');
  panel.className = 'ut-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', BRAND_NAME + ' live chat');

  // Header
  var header = document.createElement('div');
  header.className = 'ut-header';
  var headerText = document.createElement('div');
  var titleEl = document.createElement('p');
  titleEl.className = 'ut-title';
  titleEl.textContent = AGENT_NAME + ' · ' + BRAND_NAME;
  var subEl = document.createElement('p');
  subEl.className = 'ut-sub';
  subEl.textContent = 'Academic Coordinator · Replies in seconds';
  headerText.appendChild(titleEl);
  headerText.appendChild(subEl);

  var closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ut-close';
  closeBtn.setAttribute('aria-label', 'Close chat');
  closeBtn.textContent = '×';
  header.appendChild(headerText);
  header.appendChild(closeBtn);
  panel.appendChild(header);

  // Compact signed-in / chatting-as strip (visible once email is verified)
  var identityBar = document.createElement('div');
  identityBar.className = 'ut-identity';
  var identityPrefix = document.createElement('span');
  identityPrefix.textContent = hasPrefilledValidEmail ? 'Signed in as' : 'Chatting as';
  var identityEmailEl = document.createElement('span');
  identityEmailEl.className = 'ut-identity-email';
  identityEmailEl.textContent = visitorInfo.email || '';
  identityBar.appendChild(identityPrefix);
  identityBar.appendChild(identityEmailEl);
  panel.appendChild(identityBar);

  // Pre-Chat Email Gate (auto-skipped if logged-in student email is already valid)
  var gateForm = document.createElement('form');
  gateForm.className = 'ut-gate';
  gateForm.noValidate = true;

  var gateCard = document.createElement('div');
  gateCard.className = 'ut-gate-card';

  var gateTitle = document.createElement('h3');
  gateTitle.className = 'ut-gate-title';
  gateTitle.textContent = 'Start a chat with ' + AGENT_NAME;

  var gateNote = document.createElement('div');
  gateNote.className = 'ut-gate-note';
  var gateNoteDot = document.createElement('span');
  gateNoteDot.className = 'ut-gate-note-dot';
  var gateNoteText = document.createElement('span');
  gateNoteText.textContent = 'Instant chat with a real support person — no waiting.';
  gateNote.appendChild(gateNoteDot);
  gateNote.appendChild(gateNoteText);

  var gateDesc = document.createElement('p');
  gateDesc.className = 'ut-gate-desc';
  gateDesc.textContent = 'Enter your email so our academic coordinator can send your tutor quote and follow up if you close the page.';

  var nameField = document.createElement('div');
  nameField.className = 'ut-field';
  var nameLabel = document.createElement('label');
  nameLabel.className = 'ut-label';
  nameLabel.textContent = 'Your Name (optional)';
  var nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = 'e.g. Ayesha Khan';
  nameInput.value = visitorInfo.name;
  nameField.appendChild(nameLabel);
  nameField.appendChild(nameInput);

  var emailField = document.createElement('div');
  emailField.className = 'ut-field';
  var emailLabel = document.createElement('label');
  emailLabel.className = 'ut-label';
  emailLabel.textContent = 'Email Address *';
  var emailInput = document.createElement('input');
  emailInput.type = 'email';
  emailInput.required = true;
  emailInput.placeholder = 'you@university.edu';
  emailInput.value = visitorInfo.email || prefilledDraftEmail;
  emailField.appendChild(emailLabel);
  emailField.appendChild(emailInput);

  var phoneField = document.createElement('div');
  phoneField.className = 'ut-field';
  var phoneLabel = document.createElement('label');
  phoneLabel.className = 'ut-label';
  phoneLabel.textContent = 'WhatsApp Number (optional)';
  var phoneInput = document.createElement('input');
  phoneInput.type = 'tel';
  phoneInput.placeholder = 'Enter WhatsApp number';
  phoneInput.value = visitorInfo.phone;
  phoneField.appendChild(phoneLabel);
  phoneField.appendChild(phoneInput);

  var gateErrorEl = document.createElement('div');
  gateErrorEl.className = 'ut-gate-error';

  var gateBtn = document.createElement('button');
  gateBtn.type = 'submit';
  gateBtn.className = 'ut-gate-btn';
  gateBtn.textContent = 'Start Chat';

  gateCard.appendChild(gateTitle);
  gateCard.appendChild(gateNote);
  gateCard.appendChild(gateDesc);
  gateCard.appendChild(emailField);
  gateCard.appendChild(nameField);
  gateCard.appendChild(phoneField);
  gateCard.appendChild(gateErrorEl);
  gateCard.appendChild(gateBtn);
  gateForm.appendChild(gateCard);
  panel.appendChild(gateForm);

  // Messages container
  var messagesEl = document.createElement('div');
  messagesEl.className = 'ut-messages';
  panel.appendChild(messagesEl);

  // Error bar
  var errorEl = document.createElement('div');
  errorEl.className = 'ut-error';
  panel.appendChild(errorEl);

  // Attachment preview bar
  var attachBar = document.createElement('div');
  attachBar.className = 'ut-attach-bar';
  var attachLabel = document.createElement('span');
  var attachClearBtn = document.createElement('button');
  attachClearBtn.type = 'button';
  attachClearBtn.className = 'ut-attach-clear';
  attachClearBtn.textContent = '×';
  attachBar.appendChild(attachLabel);
  attachBar.appendChild(attachClearBtn);
  panel.appendChild(attachBar);

  // Composer form
  var form = document.createElement('form');
  form.className = 'ut-form';

  var fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif,application/pdf,.docx,.txt';
  fileInput.style.display = 'none';

  var attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'ut-attach-btn';
  attachBtn.title = 'Attach rubric, syllabus, or image';
  attachBtn.setAttribute('aria-label', 'Attach file');
  attachBtn.textContent = '+';

  var textInput = document.createElement('input');
  textInput.type = 'text';
  textInput.className = 'ut-input';
  textInput.placeholder = 'Type your message...';

  var sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'ut-send';
  sendBtn.textContent = 'Send';

  form.appendChild(fileInput);
  form.appendChild(attachBtn);
  form.appendChild(textInput);
  form.appendChild(sendBtn);
  panel.appendChild(form);

  // Launcher button
  var launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'ut-launcher';
  launcher.setAttribute('aria-label', 'Chat with ' + AGENT_NAME);

  var iconWrap = document.createElement('span');
  iconWrap.className = 'ut-launcher-icon-wrap';

  var svgNs = 'http://www.w3.org/2000/svg';
  var chatSvg = document.createElementNS(svgNs, 'svg');
  chatSvg.setAttribute('class', 'ut-launcher-icon');
  chatSvg.setAttribute('viewBox', '0 0 24 24');
  chatSvg.setAttribute('fill', 'none');
  chatSvg.setAttribute('aria-hidden', 'true');

  var bubblePath = document.createElementNS(svgNs, 'path');
  bubblePath.setAttribute(
    'd',
    'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z'
  );
  bubblePath.setAttribute('fill', '#FFFFFF');
  chatSvg.appendChild(bubblePath);

  var dotCoords = [8.7, 12, 15.3];
  for (var di = 0; di < dotCoords.length; di++) {
    var msgDot = document.createElementNS(svgNs, 'circle');
    msgDot.setAttribute('cx', String(dotCoords[di]));
    msgDot.setAttribute('cy', '11.8');
    msgDot.setAttribute('r', '1.15');
    msgDot.setAttribute('fill', '#075E54');
    chatSvg.appendChild(msgDot);
  }

  var dot = document.createElement('span');
  dot.className = 'ut-launcher-dot';
  iconWrap.appendChild(chatSvg);
  iconWrap.appendChild(dot);

  var launcherLabel = document.createElement('span');
  launcherLabel.textContent = 'Chat with ' + AGENT_NAME;
  launcher.appendChild(iconWrap);
  launcher.appendChild(launcherLabel);

  wrap.appendChild(panel);
  wrap.appendChild(launcher);
  shadow.appendChild(wrap);

  function needsEmailGate() {
    return !sessionId && !isValidEmail(visitorInfo.email);
  }

  function syncViewMode() {
    var showGate = needsEmailGate();
    if (showGate) {
      gateForm.classList.add('show');
      messagesEl.classList.remove('show');
      form.classList.remove('show');
      identityBar.classList.remove('show');
    } else {
      gateForm.classList.remove('show');
      messagesEl.classList.add('show');
      form.classList.add('show');
      identityEmailEl.textContent = visitorInfo.email;
      identityPrefix.textContent = hasPrefilledValidEmail ? 'Signed in as' : 'Chatting as';
      if (visitorInfo.email) {
        identityBar.classList.add('show');
      }
    }
  }

  function showGateError(msg, suggestion) {
    while (gateErrorEl.firstChild) {
      gateErrorEl.removeChild(gateErrorEl.firstChild);
    }
    if (!msg) {
      gateErrorEl.classList.remove('show');
      return;
    }
    var msgSpan = document.createElement('span');
    msgSpan.textContent = msg;
    gateErrorEl.appendChild(msgSpan);

    if (typeof suggestion === 'string' && suggestion) {
      var fixBtn = document.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'ut-gate-fix-btn';
      fixBtn.textContent = 'Use ' + suggestion;
      fixBtn.addEventListener('click', function () {
        emailInput.value = suggestion;
        showGateError('');
        gateBtn.focus();
      });
      gateErrorEl.appendChild(fixBtn);
    }

    gateErrorEl.classList.add('show');
  }

  function showError(msg) {
    if (!msg) {
      errorEl.style.display = 'none';
      errorEl.textContent = '';
      return;
    }
    errorEl.textContent = msg;
    errorEl.style.display = 'block';
  }

  function safeMediaUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return null;
    if (!rawUrl.startsWith('/api/whatsapp/media/')) return null;
    return STUDIO_ORIGIN + rawUrl;
  }

  function renderMessages() {
    while (messagesEl.firstChild) {
      messagesEl.removeChild(messagesEl.firstChild);
    }

    var list = renderedMessages.length > 0 ? renderedMessages : [
      {
        id: 'welcome',
        role: 'assistant',
        text: 'Hey! I\\'m ' + AGENT_NAME + ' from ' + BRAND_NAME + '. What are you working on today?',
        timestamp: '',
      },
    ];

    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var isUser = m.role === 'user';
      var row = document.createElement('div');
      row.className = 'ut-row ' + (isUser ? 'user' : 'agent');

      var bubble = document.createElement('div');
      bubble.className = 'ut-bubble';

      if (!isUser) {
        var sender = document.createElement('div');
        sender.className = 'ut-sender';
        sender.textContent = m.role === 'human_agent' ? 'Academic Coordinator' : AGENT_NAME;
        bubble.appendChild(sender);
      }

      var resolvedMedia = safeMediaUrl(m.mediaUrl);
      if (resolvedMedia) {
        if (m.mediaKind === 'image' || m.mediaKind === 'sticker') {
          var img = document.createElement('img');
          img.className = 'ut-img';
          img.src = resolvedMedia;
          img.alt = m.attachmentName || 'Uploaded image';
          bubble.appendChild(img);
        } else if (m.mediaKind === 'video') {
          var video = document.createElement('video');
          video.className = 'ut-video';
          video.src = resolvedMedia;
          video.controls = true;
          video.playsInline = true;
          bubble.appendChild(video);
        } else if (m.mediaKind === 'audio') {
          var audio = document.createElement('audio');
          audio.className = 'ut-audio';
          audio.src = resolvedMedia;
          audio.controls = true;
          bubble.appendChild(audio);
        } else {
          var link = document.createElement('a');
          link.className = 'ut-file-link';
          link.href = resolvedMedia;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = m.attachmentName || 'Attached file';
          bubble.appendChild(link);
        }
      }

      if (m.text) {
        var textNode = document.createElement('div');
        textNode.textContent = m.text;
        bubble.appendChild(textNode);
      }

      if (m.timestamp) {
        var timeEl = document.createElement('div');
        timeEl.className = 'ut-time';
        timeEl.textContent = m.timestamp;
        bubble.appendChild(timeEl);
      }

      row.appendChild(bubble);
      messagesEl.appendChild(row);
    }

    if (isSending) {
      var typing = document.createElement('div');
      typing.className = 'ut-typing';
      typing.textContent = AGENT_NAME + ' is typing...';
      messagesEl.appendChild(typing);
    }

    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function getContactPayload() {
    var name = (nameInput.value || visitorInfo.name || '').trim().slice(0, 80);
    var email = (emailInput.value || visitorInfo.email || '').trim().slice(0, 254).toLowerCase();
    var phone = (phoneInput.value || visitorInfo.phone || '').trim().slice(0, 30);
    return {
      name: name,
      email: email,
      visitorPhone: phone,
      pageUrl: window.location.href.slice(0, 400),
    };
  }

  function ensureSession() {
    if (sessionId && sessionToken) {
      return Promise.resolve({ sessionId: sessionId, sessionToken: sessionToken });
    }
    var contact = getContactPayload();
    var emailCheck = validateEmailLocally(contact.email);
    if (!emailCheck.ok) {
      var localErr = new Error(emailCheck.error || 'Please enter a valid email address so our coordinator can follow up.');
      localErr.suggestion = emailCheck.suggestion || null;
      return Promise.reject(localErr);
    }
    contact.email = emailCheck.email;
    return fetch(STUDIO_ORIGIN + '/api/webchat/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(contact),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) {
            var apiErr = new Error((data && data.error) || 'Could not start chat session.');
            apiErr.suggestion = (data && data.suggestion) || null;
            throw apiErr;
          }
          sessionId = data.sessionId;
          sessionToken = data.sessionToken;
          visitorInfo.name = contact.name;
          visitorInfo.email = (data.conversation && data.conversation.visitorEmail) || contact.email;
          visitorInfo.phone = contact.visitorPhone;
          if (data.conversation && Array.isArray(data.conversation.messages)) {
            renderedMessages = data.conversation.messages;
          }
          syncViewMode();
          renderMessages();
          return { sessionId: sessionId, sessionToken: sessionToken };
        });
      });
  }

  function pollSession() {
    if (!isOpen || !sessionId || !sessionToken || isSending) return;
    fetch(STUDIO_ORIGIN + '/api/webchat/session/' + encodeURIComponent(sessionId), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + sessionToken },
    })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        if (data && data.conversation && Array.isArray(data.conversation.messages)) {
          if (data.conversation.messages.length !== renderedMessages.length) {
            renderedMessages = data.conversation.messages;
            renderMessages();
          }
        }
      })
      .catch(function () {});
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollSession, 3500);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function toggleOpen(next) {
    isOpen = typeof next === 'boolean' ? next : !isOpen;
    if (isOpen) {
      panel.classList.add('open');
      syncViewMode();
      renderMessages();
      startPolling();
      if (needsEmailGate() && prefillValidationError && !gateErrorEl.classList.contains('show')) {
        showGateError(prefillValidationError.error, prefillValidationError.suggestion);
      }
      setTimeout(function () {
        if (needsEmailGate()) {
          emailInput.focus();
        } else {
          textInput.focus();
        }
      }, 60);
    } else {
      panel.classList.remove('open');
      stopPolling();
    }
  }

  launcher.addEventListener('click', function () { toggleOpen(); });
  closeBtn.addEventListener('click', function () { toggleOpen(false); });
  attachBtn.addEventListener('click', function () { fileInput.click(); });
  attachClearBtn.addEventListener('click', function () {
    pendingFile = null;
    fileInput.value = '';
    attachBar.classList.remove('show');
  });

  emailInput.addEventListener('blur', function () {
    var normalized = emailInput.value.trim().toLowerCase();
    emailInput.value = normalized;
    if (!normalized) {
      showGateError('');
      return;
    }
    var check = validateEmailLocally(normalized);
    if (!check.ok) {
      showGateError(check.error, check.suggestion);
    } else {
      showGateError('');
    }
  });

  emailInput.addEventListener('input', function () {
    var normalized = emailInput.value.trim().toLowerCase();
    if (!normalized || validateEmailLocally(normalized).ok) {
      showGateError('');
    }
  });

  gateForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (isStartingSession) return;
    var normalized = emailInput.value.trim().toLowerCase();
    emailInput.value = normalized;
    var emailCheck = validateEmailLocally(normalized);
    if (!emailCheck.ok) {
      showGateError(
        emailCheck.error || 'Please enter a valid email address (for example, name@domain.com).',
        emailCheck.suggestion
      );
      emailInput.focus();
      return;
    }

    showGateError('');
    isStartingSession = true;
    gateBtn.disabled = true;
    gateBtn.textContent = 'Verifying Email...';

    visitorInfo.name = nameInput.value.trim().slice(0, 80);
    visitorInfo.email = emailCheck.email;
    visitorInfo.phone = phoneInput.value.trim().slice(0, 30);

    ensureSession()
      .then(function () {
        prefillValidationError = null;
        syncViewMode();
        setTimeout(function () { textInput.focus(); }, 60);
      })
      .catch(function (err) {
        visitorInfo.email = '';
        hasPrefilledValidEmail = false;
        showGateError(
          (err && err.message) || 'Could not start chat right now. Please try again.',
          err && err.suggestion
        );
        emailInput.focus();
      })
      .finally(function () {
        isStartingSession = false;
        gateBtn.disabled = false;
        gateBtn.textContent = 'Start Chat';
      });
  });

  fileInput.addEventListener('change', function () {
    showError('');
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) {
      showError('Please upload a file smaller than 8 MB.');
      fileInput.value = '';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var res = typeof reader.result === 'string' ? reader.result : '';
      var comma = res.indexOf(',');
      var base64Data = comma >= 0 ? res.slice(comma + 1) : res;
      pendingFile = {
        name: f.name.slice(0, 120),
        mimeType: f.type || 'application/octet-stream',
        base64Data: base64Data,
      };
      attachLabel.textContent = 'Attached: ' + pendingFile.name;
      attachBar.classList.add('show');
    };
    reader.readAsDataURL(f);
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (isSending) return;
    if (needsEmailGate()) {
      syncViewMode();
      showGateError('Please enter your email address first.');
      emailInput.focus();
      return;
    }
    var text = textInput.value.trim();
    if (!text && !pendingFile) return;

    showError('');
    isSending = true;
    sendBtn.disabled = true;

    var fileToSend = pendingFile;
    textInput.value = '';
    pendingFile = null;
    fileInput.value = '';
    attachBar.classList.remove('show');

    // Optimistic message bubble
    var hadSessionBeforeSend = Boolean(sessionId && sessionToken);
    var prevMessagesCount = renderedMessages.length;
    renderedMessages = renderedMessages.concat([
      {
        id: 'local-' + Date.now(),
        role: 'user',
        text: text || (fileToSend ? '[Uploaded: ' + fileToSend.name + ']' : ''),
        timestamp: '',
      },
    ]);
    renderMessages();

    ensureSession()
      .then(function (sess) {
        var contact = getContactPayload();
        return fetch(STUDIO_ORIGIN + '/api/webchat/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + sess.sessionToken,
          },
          body: JSON.stringify({
            sessionId: sess.sessionId,
            text: text,
            attachment: fileToSend || undefined,
            name: contact.name,
            email: contact.email,
            visitorPhone: contact.visitorPhone,
            pageUrl: contact.pageUrl,
          }),
        });
      })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) throw new Error((data && data.error) || 'Failed to send message.');
          if (data && data.conversation && Array.isArray(data.conversation.messages)) {
            renderedMessages = data.conversation.messages;
          }
        });
      })
      .catch(function (err) {
        if (!hadSessionBeforeSend && !sessionId) {
          renderedMessages = renderedMessages.slice(0, prevMessagesCount);
          if (text && !textInput.value) textInput.value = text;
          visitorInfo.email = '';
          hasPrefilledValidEmail = false;
          syncViewMode();
          showGateError(
            (err && err.message) || 'Please enter a valid, active email address.',
            err && err.suggestion
          );
          emailInput.focus();
          return;
        }
        showError((err && err.message) || 'Could not reach support right now.');
      })
      .finally(function () {
        isSending = false;
        sendBtn.disabled = false;
        renderMessages();
      });
  });

  function mountWidget() {
    if (!document.body) return;
    document.body.appendChild(host);
    syncViewMode();
    renderMessages();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountWidget);
  } else {
    mountWidget();
  }
})();
`;
}
