import dns from 'dns';

export interface EmailValidationResult {
  ok: boolean;
  email?: string;
  error?: string;
  suggestion?: string;
  reason?:
    | 'empty'
    | 'syntax'
    | 'placeholder'
    | 'disposable'
    | 'typo'
    | 'no_mx'
    | 'undeliverable';
}

export const COMMON_DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gmali.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmeil.com': 'gmail.com',
  'gimail.com': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com',
  'gmail.cim': 'gmail.com',
  'gmail.vom': 'gmail.com',
  'gmail.xom': 'gmail.com',
  'gmail.ocm': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'yaoo.com': 'yahoo.com',
  'yahho.com': 'yahoo.com',
  'yahool.com': 'yahoo.com',
  'yhaoo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'yahoo.cm': 'yahoo.com',
  'yahoo.om': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmai.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'hotamil.com': 'hotmail.com',
  'hotmaill.com': 'hotmail.com',
  'homail.com': 'hotmail.com',
  'htmail.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'hotmail.cm': 'hotmail.com',
  'hotmail.om': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com',
  'outloook.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'otlook.com': 'outlook.com',
  'oulook.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'outlook.cm': 'outlook.com',
  'outlook.om': 'outlook.com',
  'iclod.com': 'icloud.com',
  'icoud.com': 'icloud.com',
  'icluod.com': 'icloud.com',
  'icloud.con': 'icloud.com',
  'icloud.cm': 'icloud.com',
  'protonmal.com': 'protonmail.com',
  'protonmai.com': 'protonmail.com',
  'protonmail.con': 'protonmail.com',
  'live.con': 'live.com',
  'live.cm': 'live.com',
  'aol.con': 'aol.com',
  'aol.cm': 'aol.com',
};

export const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'tempail.com',
  'tempmailo.com',
  '10minutemail.com',
  '10minutemail.net',
  '10minmail.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamail.biz',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'cool.fr.nf',
  'jetable.fr.nf',
  'courriel.fr.nf',
  'trashmail.com',
  'trashmail.net',
  'trashmail.org',
  'trashmail.me',
  'throwawaymail.com',
  'getnada.com',
  'nada.email',
  'maildrop.cc',
  'dispostable.com',
  'fakeinbox.com',
  'mintemail.com',
  'mohmal.com',
  'emailondeck.com',
  'burnermail.io',
  'inboxkitten.com',
  'harakirimail.com',
  'mailnesia.com',
  'mytemp.email',
  'tmpmail.org',
  'tmpmail.net',
  'crazymailing.com',
  'discard.email',
  'spamgourmet.com',
  'anonbox.net',
  'incognitomail.org',
  'mailexpire.com',
  'mailcatch.com',
  'moakt.com',
  'fakemailgenerator.com',
  'armyspy.com',
  'cuvox.de',
  'dayrep.com',
  'einrot.com',
  'fleckens.hu',
  'gustr.com',
  'jourrapide.com',
  'rhyta.com',
  'superrito.com',
  'teleworm.us',
  'dropmail.me',
  'mail-temporaire.fr',
  'tempinbox.com',
  '33mail.com',
  'spambox.us',
  'binkmail.com',
  'bobmail.info',
  'chammy.info',
  'devnullmail.com',
  'letthemeatspam.com',
  'lookugly.com',
  'meltmail.com',
  'safetymail.info',
  'sendspamhere.com',
  'sogetthis.com',
  'soodonims.com',
  'thisisnotmyrealemail.com',
  'tradermail.info',
  'wegwerfmail.de',
  'wegwerfmail.net',
  'wegwerfmail.org',
]);

const PLACEHOLDER_DOMAINS = new Set<string>([
  'example.com',
  'example.org',
  'example.net',
  'example.edu',
  'test.com',
  'test.org',
  'test.net',
  'fake.com',
  'fake.org',
  'fakeemail.com',
  'asdf.com',
  'qwerty.com',
  'abc.com',
  '123.com',
  'aaa.com',
  'zzz.com',
  'none.com',
  'null.com',
  'noemail.com',
  'nomail.com',
  'invalid.com',
  'sample.com',
  'demo.com',
  'localhost',
  'localhost.localdomain',
]);

const RESERVED_TLDS = new Set<string>([
  'test',
  'invalid',
  'local',
  'localhost',
  'example',
  'arpa',
  'lan',
  'home',
]);

const FAKE_LOCAL_PARTS = new Set<string>([
  'test',
  'testing',
  'fake',
  'asdf',
  'fdsa',
  'qwerty',
  'zxcv',
  'noemail',
  'no-email',
  'none',
  'null',
  'nil',
  'na',
  'noreply',
  'no-reply',
  'dummy',
  'sample',
  'demo',
  'aaa',
  'aaaa',
  'abc',
  'abcd',
  '123',
  '1234',
  '12345',
  '123456',
  'xxx',
  'xyz',
  'foo',
  'bar',
  'foobar',
  'spam',
  'trash',
  'junk',
]);

const CONSUMER_WEBMAIL_DOMAINS = new Set<string>([
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'icloud.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

const MX_CACHE_TTL_MS = 20 * 60 * 1000;
const PROVIDER_CACHE_TTL_MS = 25 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;
const MX_LOOKUP_TIMEOUT_MS = 3000;
const PROVIDER_API_TIMEOUT_MS = 3500;

interface CachedMxResult {
  valid: boolean;
  expiresAt: number;
}

interface CachedProviderResult {
  deliverable: boolean;
  expiresAt: number;
}

const mxCache = new Map<string, CachedMxResult>();
const providerCache = new Map<string, CachedProviderResult>();

function setBoundedCache<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

export function clearEmailValidationCaches(): void {
  mxCache.clear();
  providerCache.clear();
}

export function normalizeBasicEmail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return undefined;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) return undefined;
  return cleaned;
}

function isDisposableDomain(domain: string): boolean {
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;
  for (const d of DISPOSABLE_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${d}`)) return true;
  }
  return false;
}

function getTypoSuggestion(local: string, domain: string): string | undefined {
  const corrected = COMMON_DOMAIN_TYPOS[domain];
  if (corrected) return `${local}@${corrected}`;

  const suffixReplacements: Array<[string, string]> = [
    ['.con', '.com'],
    ['.cim', '.com'],
    ['.vom', '.com'],
    ['.xom', '.com'],
    ['.ocm', '.com'],
  ];
  for (const [badSuffix, goodSuffix] of suffixReplacements) {
    if (domain.endsWith(badSuffix) && domain.length > badSuffix.length + 1) {
      return `${local}@${domain.slice(0, -badSuffix.length)}${goodSuffix}`;
    }
  }
  return undefined;
}

export function validateEmailStatically(raw: unknown): EmailValidationResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return {
      ok: false,
      reason: 'empty',
      error: 'Please enter your email address so our coordinator can follow up.',
    };
  }

  const email = raw.trim().toLowerCase();
  if (email.length > 254) {
    return {
      ok: false,
      reason: 'syntax',
      error: 'Please enter a valid email address (for example, name@domain.com).',
    };
  }

  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) {
    return {
      ok: false,
      reason: 'syntax',
      error: 'Please enter a valid email address (for example, name@domain.com).',
    };
  }

  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);

  if (
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)
  ) {
    return {
      ok: false,
      reason: 'syntax',
      error: 'Please enter a valid email address (for example, name@domain.com).',
    };
  }

  if (
    !domain ||
    domain.length > 253 ||
    !domain.includes('.') ||
    domain.includes('..') ||
    domain.startsWith('.') ||
    domain.endsWith('.')
  ) {
    return {
      ok: false,
      reason: 'syntax',
      error: 'Please enter a valid email address (for example, name@domain.com).',
    };
  }

  const labels = domain.split('.');
  const tld = labels[labels.length - 1];
  const validLabels = labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9-]+$/.test(label) &&
      !label.startsWith('-') &&
      !label.endsWith('-')
  );
  const validTld = /^[a-z]{2,24}$/.test(tld) || /^xn--[a-z0-9]{2,59}$/.test(tld);

  if (!validLabels || !validTld) {
    return {
      ok: false,
      reason: 'syntax',
      error: 'Please enter a valid email address (for example, name@domain.com).',
    };
  }

  if (RESERVED_TLDS.has(tld) || PLACEHOLDER_DOMAINS.has(domain)) {
    return {
      ok: false,
      reason: 'placeholder',
      error: 'Please use a real, personal or university email address (not a placeholder).',
    };
  }

  const primaryLabel = labels[0];
  if (
    (local === primaryLabel &&
      ['test', 'fake', 'asdf', 'demo', 'admin', 'user', 'abc', 'xyz', '123', 'sample', 'example'].includes(
        local
      )) ||
    (FAKE_LOCAL_PARTS.has(local) && CONSUMER_WEBMAIL_DOMAINS.has(domain)) ||
    /^(.)\1{2,}$/.test(primaryLabel)
  ) {
    return {
      ok: false,
      reason: 'placeholder',
      error: 'Please use your real email address so our coordinator can send your quote.',
    };
  }

  if (isDisposableDomain(domain)) {
    return {
      ok: false,
      reason: 'disposable',
      error: 'Temporary or disposable email addresses are not supported. Please use a permanent email.',
    };
  }

  const suggestion = getTypoSuggestion(local, domain);
  if (suggestion) {
    return {
      ok: false,
      reason: 'typo',
      suggestion,
      error: `Did you mean ${suggestion}? Please check your email domain spelling.`,
    };
  }

  return { ok: true, email };
}

async function resolveMxWithTimeout(domain: string): Promise<boolean> {
  const cached = mxCache.get(domain);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return cached.valid;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      dns.promises.resolveMx(domain),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('MX_TIMEOUT'));
        }, MX_LOOKUP_TIMEOUT_MS);
      }),
    ]);

    const hasValidMx =
      Array.isArray(records) &&
      records.some((rec) => {
        const exchange = typeof rec?.exchange === 'string' ? rec.exchange.trim() : '';
        return Boolean(exchange && exchange !== '.' && exchange.includes('.'));
      });

    setBoundedCache(mxCache, domain, {
      valid: hasValidMx,
      expiresAt: Date.now() + MX_CACHE_TTL_MS,
    });
    return hasValidMx;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // Cache definitive negative DNS results briefly; avoid poisoning cache on transient ETIMEOUT/EAI_AGAIN
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      setBoundedCache(mxCache, domain, {
        valid: false,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
    }
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type ValidationProvider = 'abstract' | 'zerobounce' | 'kickbox';

function normalizeProvider(raw?: string): ValidationProvider | undefined {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'abstract' || val === 'zerobounce' || val === 'kickbox') {
    return val;
  }
  return undefined;
}

async function checkMailboxWithProvider(email: string): Promise<boolean> {
  const provider = normalizeProvider(process.env.EMAIL_VALIDATION_PROVIDER);
  const apiKey = (process.env.EMAIL_VALIDATION_API_KEY || '').trim();
  if (!provider || !apiKey) {
    return true;
  }

  const cacheKey = `${provider}:${email}`;
  const cached = providerCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.deliverable;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_API_TIMEOUT_MS);

  try {
    let endpoint = '';
    if (provider === 'abstract') {
      endpoint = `https://emailvalidation.abstractapi.com/v1/?api_key=${encodeURIComponent(
        apiKey
      )}&email=${encodeURIComponent(email)}`;
    } else if (provider === 'zerobounce') {
      endpoint = `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(
        apiKey
      )}&email=${encodeURIComponent(email)}`;
    } else {
      endpoint = `https://api.kickbox.com/v2/verify?email=${encodeURIComponent(
        email
      )}&apikey=${encodeURIComponent(apiKey)}`;
    }

    const response = await fetch(endpoint, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      console.warn(`[EmailValidation] Provider ${provider} returned HTTP ${response.status}; falling back to MX checks.`);
      return true;
    }

    const data = (await response.json()) as Record<string, unknown>;
    let deliverable = true;

    if (provider === 'abstract') {
      const deliverability =
        typeof data.deliverability === 'string' ? data.deliverability.toUpperCase() : '';
      const isDisposable = Boolean(
        (data.is_disposable_email as { value?: boolean } | undefined)?.value
      );
      const isValidFormat = (data.is_valid_format as { value?: boolean } | undefined)?.value;
      const isMxFound = (data.is_mx_found as { value?: boolean } | undefined)?.value;
      if (
        deliverability === 'UNDELIVERABLE' ||
        isDisposable ||
        isValidFormat === false ||
        isMxFound === false
      ) {
        deliverable = false;
      }
    } else if (provider === 'zerobounce') {
      const status = typeof data.status === 'string' ? data.status.toLowerCase() : '';
      const subStatus =
        typeof data.sub_status === 'string' ? data.sub_status.toLowerCase() : '';
      if (
        status === 'invalid' ||
        status === 'spamtrap' ||
        status === 'abuse' ||
        status === 'do_not_mail' ||
        subStatus === 'disposable'
      ) {
        deliverable = false;
      }
    } else if (provider === 'kickbox') {
      const result = typeof data.result === 'string' ? data.result.toLowerCase() : '';
      const disposable = Boolean(data.disposable);
      if (result === 'undeliverable' || disposable) {
        deliverable = false;
      }
    }

    setBoundedCache(providerCache, cacheKey, {
      deliverable,
      expiresAt: Date.now() + PROVIDER_CACHE_TTL_MS,
    });
    return deliverable;
  } catch (err) {
    const errName = err instanceof Error ? err.name : 'Error';
    console.warn(`[EmailValidation] Provider ${provider} check skipped (${errName}); falling back to MX checks.`);
    return true;
  } finally {
    clearTimeout(timer);
  }
}

export async function validateVisitorEmail(
  raw: unknown,
  options?: { skipNetwork?: boolean }
): Promise<EmailValidationResult> {
  const staticCheck = validateEmailStatically(raw);
  if (!staticCheck.ok || !staticCheck.email) {
    return staticCheck;
  }

  if (options?.skipNetwork) {
    return staticCheck;
  }

  const email = staticCheck.email;
  const domain = email.split('@')[1];

  const hasMx = await resolveMxWithTimeout(domain);
  if (!hasMx) {
    return {
      ok: false,
      reason: 'no_mx',
      error: 'Please enter a valid, active email address. That domain cannot receive email.',
    };
  }

  const providerOk = await checkMailboxWithProvider(email);
  if (!providerOk) {
    return {
      ok: false,
      reason: 'undeliverable',
      error: 'Please enter a valid, active email address.',
    };
  }

  return { ok: true, email };
}
