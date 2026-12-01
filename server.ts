import 'dotenv/config';
import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { promisify } from 'util';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import * as webpush from 'web-push';

const execFileAsync = promisify(execFile);
import {
  buildSystemPrompt,
  DEFAULT_KB_CONFIG,
  findBestMatchingFaq,
} from './src/utils/promptBuilder.ts';
import { buildEmbeddableWidgetScript } from './src/utils/widgetScript.ts';
import {
  normalizeBasicEmail,
  validateVisitorEmail,
} from './src/utils/emailValidator.ts';
import type {
  AdminNotificationSettings,
  ChatApiRequest,
  ChatApiResponse,
  EscalationTicket,
  KnowledgeBaseConfig,
  KnowledgeBaseFaqItem,
  LeadProfile,
  LiveConversation,
  WebhookTrafficEntry,
  WhatsAppConnectionStatus,
  WhatsAppVerifyResult,
} from './src/types/agent.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_GRAPH_VERSIONS = [
  'v27.0',
  'v26.0',
  'v25.0',
  'v24.0',
  'v23.0',
  'v22.0',
  'v21.0',
] as const;
const DEFAULT_GRAPH_API_VERSION = 'v25.0';
const BUSINESS_SELF_PHONE = '19178094906';
const DEFAULT_EXTERNAL_TEST_PHONE = '923229524271';
const DEFAULT_ADMIN_ALERT_PHONE = '923229524271';
const DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.resolve(__dirname, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');
const MEDIA_DIR = path.resolve(DATA_DIR, 'media');

function cleanEnvValue(raw?: string): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function inspectEnvHygiene(): { clean: boolean; issues: string[] } {
  const keys = [
    'GEMINI_API_KEY',
    'WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_VERIFY_TOKEN',
    'WHATSAPP_APP_SECRET',
  ] as const;
  const issues: string[] = [];
  for (const key of keys) {
    const raw = process.env[key];
    if (!raw) continue;
    if (raw !== raw.trim()) {
      issues.push(`${key} had leading/trailing whitespace (auto-trimmed at runtime)`);
    }
    const trimmed = raw.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      issues.push(`${key} had surrounding quotes (auto-stripped at runtime)`);
    }
  }
  return { clean: issues.length === 0, issues };
}

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  deviceLabel?: string;
  createdAt: string;
}

interface ServerStore {
  config: KnowledgeBaseConfig;
  phoneNumberIdOverride?: string;
  graphApiVersionOverride?: string;
  lastVerification: WhatsAppVerifyResult | null;
  conversations: Record<string, LiveConversation>;
  tickets: EscalationTicket[];
  webhookLogs: WebhookTrafficEntry[];
  adminNotification: AdminNotificationSettings;
  webchatTokens: Record<string, string>;
  vapidKeys?: { publicKey: string; privateKey: string };
  pushSubscriptions: PushSubscriptionRecord[];
}

function sanitizeFaqItems(raw: unknown): KnowledgeBaseFaqItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: KnowledgeBaseFaqItem[] = [];
  for (const entry of raw.slice(0, 200)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<KnowledgeBaseFaqItem>;
    const question = typeof item.question === 'string' ? item.question.trim().slice(0, 500) : '';
    const answer = typeof item.answer === 'string' ? item.answer.trim().slice(0, 2500) : '';
    if (!question || !answer) continue;
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 80)
        : `faq-${Date.now()}-${cleaned.length}`;
    const category =
      typeof item.category === 'string' && item.category.trim()
        ? item.category.trim().slice(0, 40)
        : 'General';
    const keywords =
      typeof item.keywords === 'string' ? item.keywords.trim().slice(0, 300) : '';
    cleaned.push({
      id,
      category,
      question,
      keywords: keywords || undefined,
      answer,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    });
  }
  return cleaned;
}

function loadStore(): ServerStore {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ServerStore>;
      const mergedConfig: KnowledgeBaseConfig = {
        ...DEFAULT_KB_CONFIG,
        ...(parsed.config || {}),
        faqItems: Array.isArray(parsed.config?.faqItems)
          ? sanitizeFaqItems(parsed.config.faqItems)
          : DEFAULT_KB_CONFIG.faqItems,
      };
      const envAlertPhone = cleanEnvValue(process.env.ADMIN_ALERT_PHONE).replace(/\D/g, '');
      const defaultAdminNotification: AdminNotificationSettings = {
        enabled: true,
        phone: envAlertPhone || DEFAULT_ADMIN_ALERT_PHONE,
        lastAttempt: null,
      };
      const loadedAdmin = parsed.adminNotification;
      const adminNotification: AdminNotificationSettings = loadedAdmin
        ? {
            enabled: typeof loadedAdmin.enabled === 'boolean' ? loadedAdmin.enabled : true,
            phone:
              typeof loadedAdmin.phone === 'string' && loadedAdmin.phone.replace(/\D/g, '')
                ? loadedAdmin.phone.replace(/\D/g, '')
                : envAlertPhone || DEFAULT_ADMIN_ALERT_PHONE,
            lastAttempt: loadedAdmin.lastAttempt ?? null,
          }
        : defaultAdminNotification;

      return {
        config: mergedConfig,
        phoneNumberIdOverride:
          typeof parsed.phoneNumberIdOverride === 'string'
            ? parsed.phoneNumberIdOverride
            : undefined,
        graphApiVersionOverride:
          typeof parsed.graphApiVersionOverride === 'string' &&
          (ALLOWED_GRAPH_VERSIONS as readonly string[]).includes(parsed.graphApiVersionOverride)
            ? parsed.graphApiVersionOverride
            : undefined,
        lastVerification: parsed.lastVerification || null,
        conversations: parsed.conversations || {},
        tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
        webhookLogs: Array.isArray(parsed.webhookLogs) ? parsed.webhookLogs.slice(0, 20) : [],
        adminNotification,
        webchatTokens:
          parsed.webchatTokens && typeof parsed.webchatTokens === 'object'
            ? (parsed.webchatTokens as Record<string, string>)
            : {},
        vapidKeys:
          parsed.vapidKeys &&
          typeof parsed.vapidKeys.publicKey === 'string' &&
          typeof parsed.vapidKeys.privateKey === 'string'
            ? parsed.vapidKeys
            : undefined,
        pushSubscriptions: Array.isArray(parsed.pushSubscriptions)
          ? parsed.pushSubscriptions.filter(
              (s): s is PushSubscriptionRecord =>
                Boolean(s && typeof s.endpoint === 'string' && s.keys?.p256dh && s.keys?.auth)
            )
          : [],
      };
    }
  } catch (err) {
    console.error('[Store load error]', err);
  }
  const envAlertPhone = cleanEnvValue(process.env.ADMIN_ALERT_PHONE).replace(/\D/g, '');
  return {
    config: DEFAULT_KB_CONFIG,
    phoneNumberIdOverride: undefined,
    graphApiVersionOverride: undefined,
    lastVerification: null,
    conversations: {},
    tickets: [],
    webhookLogs: [],
    adminNotification: {
      enabled: true,
      phone: envAlertPhone || DEFAULT_ADMIN_ALERT_PHONE,
      lastAttempt: null,
    },
    webchatTokens: {},
    pushSubscriptions: [],
  };
}

let store: ServerStore = loadStore();

function ensureVapidKeys(): { publicKey: string; privateKey: string } {
  const envPub = cleanEnvValue(process.env.VAPID_PUBLIC_KEY);
  const envPriv = cleanEnvValue(process.env.VAPID_PRIVATE_KEY);
  if (envPub && envPriv) {
    webpush.setVapidDetails('mailto:alerts@university-tutors.com', envPub, envPriv);
    return { publicKey: envPub, privateKey: envPriv };
  }
  if (!store.vapidKeys?.publicKey || !store.vapidKeys?.privateKey) {
    const generated = webpush.generateVAPIDKeys();
    store.vapidKeys = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
    };
    persistStore();
  }
  webpush.setVapidDetails(
    'mailto:alerts@university-tutors.com',
    store.vapidKeys.publicKey,
    store.vapidKeys.privateKey
  );
  return store.vapidKeys;
}

ensureVapidKeys();

function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function sendPushNotificationToAll(payload: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  phone?: string;
  channel?: 'whatsapp' | 'website';
}): Promise<{ delivered: number; failed: number }> {
  const subs = store.pushSubscriptions || [];
  if (subs.length === 0) return { delivered: 0, failed: 0 };
  ensureVapidKeys();

  const jsonPayload = JSON.stringify({
    title: payload.title.slice(0, 100),
    body: payload.body.slice(0, 240),
    url: payload.url || '/',
    tag: payload.tag || 'ut-studio-alert',
    phone: payload.phone || '',
    channel: payload.channel || '',
  });

  let delivered = 0;
  let failed = 0;
  const expiredEndpoints = new Set<string>();

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          jsonPayload,
          { TTL: 3600 }
        );
        delivered += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expiredEndpoints.add(sub.endpoint);
        } else {
          console.warn('[Web Push delivery error]', statusCode || err);
        }
      }
    })
  );

  if (expiredEndpoints.size > 0) {
    store.pushSubscriptions = (store.pushSubscriptions || []).filter(
      (s) => !expiredEndpoints.has(s.endpoint)
    );
    persistStore();
  }

  return { delivered, failed };
}

function persistStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('[Store persist error]', err);
  }
}

const sseClients = new Set<Response>();
function broadcastUpdate(eventType: string, payload: unknown) {
  const data = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastSnapshot() {
  broadcastUpdate('snapshot', {
    conversations: Object.values(store.conversations).sort((a, b) =>
      b.lastActiveAt.localeCompare(a.lastActiveAt)
    ),
    tickets: store.tickets,
  });
}

const processedMessageIds = new Set<string>();
function rememberMessageId(id: string): boolean {
  if (processedMessageIds.has(id)) return false;
  processedMessageIds.add(id);
  if (processedMessageIds.size > 2000) {
    const first = processedMessageIds.values().next().value;
    if (first) processedMessageIds.delete(first);
  }
  return true;
}

class GeminiApiError extends Error {
  code: 'MISSING_KEY' | 'INVALID_KEY' | 'QUOTA_EXHAUSTED' | 'TRANSIENT';
  status: number;

  constructor(
    code: 'MISSING_KEY' | 'INVALID_KEY' | 'QUOTA_EXHAUSTED' | 'TRANSIENT',
    status: number,
    message: string
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = status;
  }
}

let cachedGeminiClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = cleanEnvValue(process.env.GEMINI_API_KEY);
  if (!apiKey) {
    throw new GeminiApiError(
      'MISSING_KEY',
      500,
      'GEMINI_API_KEY is not configured in runtime environment variables.'
    );
  }
  if (!cachedGeminiClient || cachedGeminiClient.apiKey !== apiKey) {
    cachedGeminiClient = {
      apiKey,
      client: new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
    };
  }
  return cachedGeminiClient.client;
}

function formatTimestamp(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function recordWebhookEvent(
  method: 'GET' | 'POST',
  status: number,
  event: WebhookTrafficEntry['event'],
  detail: string
) {
  const entry: WebhookTrafficEntry = {
    id: `wh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    method,
    status,
    event,
    detail,
  };
  store.webhookLogs = [entry, ...(store.webhookLogs || [])].slice(0, 20);
  persistStore();
}

function isInvalidGeminiApiKeyError(errStr: string): boolean {
  const lower = errStr.toLowerCase();
  return (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    (lower.includes('400') && lower.includes('key'))
  );
}

function isQuotaExceededError(errStr: string): boolean {
  const lower = errStr.toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('free_tier_requests') ||
    lower.includes('rate limit')
  );
}

function summarizeGeminiError(errStr: string): string {
  if (errStr.startsWith('TIMEOUT:')) return errStr;
  if (isInvalidGeminiApiKeyError(errStr)) {
    return 'HTTP 400 INVALID_ARGUMENT: GEMINI_API_KEY is invalid or restricted. Verify the key in Dokploy runtime environment variables.';
  }
  if (isQuotaExceededError(errStr)) {
    return 'HTTP 429 RESOURCE_EXHAUSTED: Gemini API quota exceeded. Check billing and quota limits for your GEMINI_API_KEY project.';
  }
  try {
    const parsedErr = JSON.parse(errStr) as {
      error?: { code?: number; status?: string; message?: string };
    };
    if (parsedErr.error) {
      const msg = (parsedErr.error.message || '').split('\n')[0].slice(0, 140);
      return `${parsedErr.error.code ?? ''} ${parsedErr.error.status ?? ''}: ${msg}`.trim();
    }
  } catch {
    // Fallback to raw slice
  }
  return errStr.slice(0, 140);
}

function buildSmartFallbackReply(
  studentText: string,
  cfg: KnowledgeBaseConfig,
  lead?: LeadProfile,
  hasMedia?: boolean
): string {
  // First check if the student's message matches an enabled entry in the Q&A Knowledge Bank
  const matchedFaq = findBestMatchingFaq(studentText, cfg.faqItems);
  if (matchedFaq) {
    return matchedFaq.answer.replace(/\*/g, '').trim();
  }

  const lower = studentText.toLowerCase();
  const isRomanUrdu =
    /\b(salam|assalam|aoa|mujhe|chahiye|hai|hain|kaise|kya|aap|mera|meri|karna|hoga|hogi|bhai|ji|shukriya|zaroorat|fees|kitni)\b/i.test(
      lower
    ) || lead?.language?.toLowerCase().includes('urdu');

  if (hasMedia && !studentText.trim()) {
    return isRomanUrdu
      ? 'Main abhi ye file open nahi kar pa rahi — zara bata dein aapko kis subject mein help chahiye?'
      : 'I could not review that file right now—could you tell me which academic task you need help with?';
  }

  const isPricingOrUrgent =
    /\b(price|pricing|cost|fee|fees|charge|charges|rate|urgent|rush|asap|human|specialist|manager|call|team|kitni|paise)\b/i.test(
      lower
    );

  if (lead?.qualificationComplete || hasMedia) {
    return `Please wait for 1 minute, I will get back shortly. If you are genuinely looking for support please let us know.

Create your account on our official portal today:

👉 *https://university-tutors.com/auth*

┌─────────────────────────────┐
│  *PORTAL SERVICES:*          │
│  ✔ Create Requests Instantly │
│  ✔ Submit Your Tasks Easily  │
│  ✔ Track Your Task Live      │
│  ✔ Talk With Tutor Anytime   │
└─────────────────────────────┘

🔒 *100% Secure & Confidential Platform*

💬 *Chat with Sara on WhatsApp:*
Reply directly to this chat anytime to get started!`;
  }

  if (lead?.subject && !lead?.goalTimeline) {
    return isRomanUrdu
      ? 'Iski exact deadline kya hai?'
      : 'What is your exact deadline for this?';
  }

  if (!lead?.subject && lead?.goalTimeline) {
    return isRomanUrdu
      ? 'Ye kis subject ya topic ke liye hai?'
      : 'Which subject or topic is this for?';
  }

  if (isPricingOrUrgent) {
    return isRomanUrdu
      ? 'Exact quote ke liye pehle subject aur details share kar dein.'
      : 'Could you share the subject or file first so I can check exact pricing?';
  }

  return isRomanUrdu
    ? 'Salam! Aaj kis cheez mein help chahiye?'
    : 'Hey! What are you working on today?';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`TIMEOUT: ${label} exceeded ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function normalizeMimeType(mimeType?: string): string {
  return (mimeType || '').toLowerCase().split(';')[0].trim();
}

function isGeminiSupportedInlineMime(mimeType: string): boolean {
  const lower = normalizeMimeType(mimeType);
  return (
    lower.startsWith('image/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('video/') ||
    lower === 'application/pdf' ||
    lower.startsWith('text/')
  );
}

function extractDocxText(base64Data: string): string | null {
  try {
    const buf = Buffer.from(base64Data, 'base64');
    // Walk ZIP local file headers to locate word/document.xml
    let offset = 0;
    while (offset + 30 < buf.length) {
      const sig = buf.readUInt32LE(offset);
      if (sig !== 0x04034b50) {
        const nextIdx = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), offset + 1);
        if (nextIdx === -1) break;
        offset = nextIdx;
        continue;
      }
      const compression = buf.readUInt16LE(offset + 8);
      const compSize = buf.readUInt32LE(offset + 18);
      const nameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const nameStart = offset + 30;
      const fileName = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
      const dataStart = nameStart + nameLen + extraLen;

      if (fileName === 'word/document.xml') {
        let xmlBuf: Buffer | null = null;
        if (compression === 0 && compSize > 0) {
          xmlBuf = buf.subarray(dataStart, dataStart + compSize);
        } else if (compression === 8) {
          // Handle both known compressed size and data-descriptor (compSize === 0)
          const sliceEnd = compSize > 0 ? dataStart + compSize : buf.length;
          xmlBuf = zlib.inflateRawSync(buf.subarray(dataStart, sliceEnd));
        }
        if (xmlBuf) {
          const xml = xmlBuf.toString('utf8');
          const plain = xml
            .replace(/<\/w:p>/g, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n\s+/g, '\n')
            .trim();
          return plain ? plain.slice(0, 12000) : null;
        }
      }

      if (compSize > 0) {
        offset = dataStart + compSize;
      } else {
        const nextIdx = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart + 1);
        if (nextIdx === -1) break;
        offset = nextIdx;
      }
    }
    return null;
  } catch (err) {
    console.warn('[DOCX text extraction failed]', err);
    return null;
  }
}

async function generateAgentReply(
  config: KnowledgeBaseConfig,
  messages: ChatApiRequest['messages'],
  currentLead: LeadProfile,
  options?: {
    chatInstructions?: string;
    isProactiveFollowUp?: boolean;
  }
): Promise<ChatApiResponse> {
  const ai = getGeminiClient();

  // Keep context window to the last 12 messages for full conversation memory
  const recentMessages = messages.slice(-12);
  const cleanedChatInstructions = options?.chatInstructions?.trim().slice(0, 2000) || '';

  const perChatSection = cleanedChatInstructions
    ? `\n\nPER-CHAT COORDINATOR INSTRUCTIONS (HIGHEST PRIORITY FOR THIS SPECIFIC STUDENT/CHAT — follow these exact instructions for this student alongside safety/media verification rules):\n${cleanedChatInstructions}`
    : '';

  const proactiveSection = options?.isProactiveFollowUp
    ? `\n\nPROACTIVE FOLLOW-UP MODE: You are initiating a short, natural follow-up message right now to this student based on the chat history and the PER-CHAT COORDINATOR INSTRUCTIONS above. Do not greet from scratch if you already chatted—continue naturally.`
    : '';

  const systemInstruction = `${buildSystemPrompt(config)}${perChatSection}${proactiveSection}

JSON OUTPUT (inspect any attached media FIRST before writing reply; keep reply brief 1-2 plain-text lines, max 18 words unless per-chat instructions require specific details, max 1 question, never repeat answered questions):
- mediaRelevance: "relevant" | "irrelevant_or_spam" | "unreadable" | "none" (evaluate the attached image/sticker/audio/video/document first; use "irrelevant_or_spam" for memes, jokes, pranks, random unrelated photos, or spam; use "none" if no media)
- mediaSummary: short <=12 word factual note of what the media actually shows/says, or null if no media
- reply: string (MUST directly match your mediaRelevance judgment and any per-chat instructions)
- handoffRequired: boolean (ALWAYS false when mediaRelevance is "irrelevant_or_spam")
- handoffReason: short string or null
- leadProfile: merge ${JSON.stringify(currentLead)} -> {subject, academicLevel, goalTimeline, language, qualificationComplete}`;

  const MAX_INLINE_BASE64_LEN = 14 * 1024 * 1024; // ~10MB binary ceiling for inlineData
  let hasMediaPayload = false;

  const contents = recentMessages.map((msg) => {
    const parts: Array<Record<string, unknown>> = [];
    if (msg.attachment?.base64Data && msg.attachment?.mimeType) {
      const mime = normalizeMimeType(msg.attachment.mimeType);
      if (
        isGeminiSupportedInlineMime(mime) &&
        msg.attachment.base64Data.length <= MAX_INLINE_BASE64_LEN
      ) {
        hasMediaPayload = true;
        parts.push({
          inlineData: {
            mimeType: mime,
            data: msg.attachment.base64Data,
          },
        });
      } else if (
        mime.includes('wordprocessingml.document') ||
        msg.attachment.name.toLowerCase().endsWith('.docx')
      ) {
        hasMediaPayload = true;
        const extracted = extractDocxText(msg.attachment.base64Data);
        if (extracted) {
          parts.push({
            text: `[Attached DOCX "${msg.attachment.name}" — read and verify relevance first]:\n${extracted.slice(0, 2000)}`,
          });
        } else {
          parts.push({
            text: `[Client sent DOCX "${msg.attachment.name}" that could not be parsed. Set mediaRelevance="unreadable" and ask for PDF/photo or pasted text.]`,
          });
        }
      } else {
        parts.push({
          text: `[Client sent file "${msg.attachment.name}" (${mime || 'unknown'}) which could not be inspected inline. Ask them to resend as a clear photo/PDF or explain what academic task they need.]`,
        });
      }
    }
    if (msg.text && msg.text.trim().length > 0) {
      parts.push({ text: msg.text });
    } else if (parts.length === 0) {
      parts.push({
        text: msg.attachment
          ? `[Uploaded file: ${msg.attachment.name}]`
          : '[Empty message received]',
      });
    } else if (msg.role === 'user') {
      parts.push({
        text: '[Client sent this media without a text caption. Inspect the media content carefully first, judge whether it is real academic material or irrelevant/meme/spam, and reply accordingly.]',
      });
    }
    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  if (options?.isProactiveFollowUp) {
    contents.push({
      role: 'user',
      parts: [
        {
          text: '[COORDINATOR TRIGGER: Send a brief, natural WhatsApp follow-up message to this student now following the PER-CHAT COORDINATOR INSTRUCTIONS.]',
        },
      ],
    });
  }

  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
  let lastError: unknown;
  let modelUsed = 'gemini-3.5-flash-lite';
  let activeContents = contents;
  let strippedUnreadableMedia = false;

  const stripInlineMediaFromContents = (
    input: Array<{ role: string; parts: Array<Record<string, unknown>> }>
  ) =>
    input.map((turn) => {
      const nextParts: Array<Record<string, unknown>> = [];
      let hadInline = false;
      for (const p of turn.parts) {
        if ('inlineData' in p) {
          hadInline = true;
        } else {
          nextParts.push(p);
        }
      }
      if (hadInline) {
        nextParts.unshift({
          text: '[System: the client attached a media file (image/sticker/audio/video) that could not be decoded or opened. Do NOT assume it is an assignment. Set mediaRelevance="unreadable" and politely ask them to resend as a clear photo/PDF or explain their academic request in text.]',
        });
      }
      return { role: turn.role, parts: nextParts };
    });

  const isMediaDecodeError = (errStr: string): boolean => {
    const lower = errStr.toLowerCase();
    return (
      lower.includes('unable to process input') ||
      lower.includes('invalid_argument') &&
        (lower.includes('image') ||
          lower.includes('audio') ||
          lower.includes('video') ||
          lower.includes('mime') ||
          lower.includes('inline'))
    );
  };

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      mediaRelevance: {
        type: Type.STRING,
        enum: ['relevant', 'irrelevant_or_spam', 'unreadable', 'none'],
      },
      mediaSummary: { type: Type.STRING, nullable: true },
      reply: { type: Type.STRING },
      handoffRequired: { type: Type.BOOLEAN },
      handoffReason: { type: Type.STRING, nullable: true },
      leadProfile: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING, nullable: true },
          academicLevel: { type: Type.STRING, nullable: true },
          goalTimeline: { type: Type.STRING, nullable: true },
          language: { type: Type.STRING },
          qualificationComplete: { type: Type.BOOLEAN },
        },
        required: ['language', 'qualificationComplete'],
      },
    },
    propertyOrdering: [
      'mediaRelevance',
      'mediaSummary',
      'reply',
      'handoffRequired',
      'handoffReason',
      'leadProfile',
    ],
    required: ['mediaRelevance', 'reply', 'handoffRequired', 'leadProfile'],
  };

  // Minimum-usage Gemini runtime config:
  // - Primary: gemini-3.5-flash-lite (recommended replacement for retired gemini-2.5-flash-lite)
  // - Transient-only fallbacks (503/500/404/timeout): gemini-3.1-flash-lite -> gemini-4-hydrogen
  // - Give multimodal requests enough time & output headroom to inspect media before replying
  // - Context window: last 6 messages
  // - HTTP 400 (invalid key) & HTTP 429 (quota) fail fast without retries
  const GEMINI_ATTEMPT_TIMEOUT_MS = hasMediaPayload ? 18000 : 10000;
  const modelChain = [
    { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined, maxOutputTokens: 200 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, maxOutputTokens: 200 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, maxOutputTokens: 340 },
  ] as const;

  const tierErrors: string[] = [];

  for (let idx = 0; idx < modelChain.length; idx++) {
    const candidate = modelChain[idx];
    const candidateModel = candidate.model;

    try {
      response = await withTimeout(
        ai.models.generateContent({
          model: candidateModel,
          contents: activeContents,
          config: {
            systemInstruction,
            maxOutputTokens: candidate.maxOutputTokens,
            ...(candidate.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
        GEMINI_ATTEMPT_TIMEOUT_MS,
        candidateModel
      );
      modelUsed = candidateModel;
      if (idx > 0) {
        console.log(`[Gemini succeeded using fallback model ${candidateModel}]`);
      }
      break;
    } catch (err) {
      lastError = err;
      const errStr = err instanceof Error ? err.message : String(err);
      const shortReason = summarizeGeminiError(errStr);

      // Fail fast on HTTP 400 invalid API key — never retry other models
      if (isInvalidGeminiApiKeyError(errStr)) {
        throw new GeminiApiError('INVALID_KEY', 400, shortReason);
      }

      // Fail fast on HTTP 429 quota exceeded — do not spam retries across models
      if (isQuotaExceededError(errStr)) {
        throw new GeminiApiError('QUOTA_EXHAUSTED', 429, shortReason);
      }

      // If an attached image/sticker/audio/video was corrupted or unsupported by Gemini's decoder,
      // strip the undecodable inline bytes and retry cleanly on the same model so the chat never breaks.
      if (hasMediaPayload && !strippedUnreadableMedia && isMediaDecodeError(errStr)) {
        console.warn(
          `[Gemini ${candidateModel} could not decode inline media; retrying with unreadable-media notice]`,
          shortReason
        );
        strippedUnreadableMedia = true;
        activeContents = stripInlineMediaFromContents(activeContents);
        idx--;
        continue;
      }

      tierErrors.push(`${candidateModel} (${shortReason})`);

      const isTransient =
        errStr.startsWith('TIMEOUT:') ||
        errStr.includes('503') ||
        errStr.includes('UNAVAILABLE') ||
        errStr.includes('overloaded') ||
        errStr.includes('404') ||
        errStr.includes('NOT_FOUND') ||
        errStr.includes('500');

      if (!isTransient) {
        throw new GeminiApiError(
          'TRANSIENT',
          502,
          `Gemini request failed on ${candidateModel}: ${shortReason}`
        );
      }

      if (idx < modelChain.length - 1) {
        console.warn(
          `[Gemini ${candidateModel} transiently unavailable, trying ${modelChain[idx + 1].model}]`,
          shortReason
        );
      }
    }
  }

  if (!response) {
    throw new GeminiApiError(
      'TRANSIENT',
      503,
      tierErrors.length > 0
        ? `Gemini temporarily unavailable — ${tierErrors.join(' -> ')}`
        : lastError instanceof Error
        ? lastError.message
        : 'Gemini API call failed.'
    );
  }

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new GeminiApiError('TRANSIENT', 502, 'Model returned an empty response.');
  }

  try {
    const parsed = JSON.parse(rawText) as ChatApiResponse;
    // Safety guard: never hand off or mark qualified on irrelevant/spam media
    if (parsed.mediaRelevance === 'irrelevant_or_spam') {
      parsed.handoffRequired = false;
      parsed.handoffReason = null;
    }
    return { ...parsed, modelUsed };
  } catch {
    // Graceful extraction if tight maxOutputTokens ever clipped trailing JSON metadata
    const replyMatch = rawText.match(/"reply"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (replyMatch?.[1]) {
      const recoveredReply = JSON.parse(`"${replyMatch[1]}"`) as string;
      const handoffRequired = /"handoffRequired"\s*:\s*true/.test(rawText);
      return {
        reply: recoveredReply,
        handoffRequired,
        handoffReason: handoffRequired ? 'Escalation triggered' : null,
        leadProfile: currentLead,
        modelUsed,
      };
    }
    throw new GeminiApiError('TRANSIENT', 502, 'Model returned malformed JSON response.');
  }
}

function isAllowedMetaMediaHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'graph.facebook.com' ||
    lower.endsWith('.fbsbx.com') ||
    lower.endsWith('.facebook.com') ||
    lower.endsWith('.whatsapp.net')
  );
}

function getEffectiveGraphApiVersion(): string {
  if (
    store.graphApiVersionOverride &&
    (ALLOWED_GRAPH_VERSIONS as readonly string[]).includes(store.graphApiVersionOverride)
  ) {
    return store.graphApiVersionOverride;
  }
  return DEFAULT_GRAPH_API_VERSION;
}

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/amr': '.amr',
  'audio/aac': '.aac',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/msword': '.doc',
  'text/plain': '.txt',
};

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.3gp': 'video/3gpp',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.amr': 'audio/amr',
  '.aac': 'audio/aac',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.txt': 'text/plain; charset=utf-8',
};

function saveIncomingMediaToDisk(
  messageId: string,
  mimeType: string,
  base64Data: string,
  originalFilename?: string
): { mediaUrl: string; mediaMimeType: string } | null {
  try {
    const cleanMime = mimeType.toLowerCase().split(';')[0].trim() || 'application/octet-stream';
    const origExt = originalFilename ? path.extname(originalFilename).toLowerCase() : '';
    const safeOrigExt = /^\.[a-z0-9]{1,8}$/.test(origExt) ? origExt : '';
    const ext = MIME_EXTENSION_MAP[cleanMime] || safeOrigExt || '.bin';

    if (!fs.existsSync(MEDIA_DIR)) {
      fs.mkdirSync(MEDIA_DIR, { recursive: true });
    }

    const hash = crypto.createHash('sha1').update(messageId).digest('hex').slice(0, 16);
    const fileName = `wa-${Date.now()}-${hash}${ext}`;
    const targetPath = path.resolve(MEDIA_DIR, fileName);
    if (!targetPath.startsWith(MEDIA_DIR + path.sep)) {
      return null;
    }

    fs.writeFileSync(targetPath, Buffer.from(base64Data, 'base64'));
    return {
      mediaUrl: `/api/whatsapp/media/${encodeURIComponent(fileName)}`,
      mediaMimeType: cleanMime,
    };
  } catch (err) {
    console.error('[Media persist error]', err);
    return null;
  }
}

function loadMediaAttachmentFromDisk(
  mediaUrl?: string,
  fallbackMimeType?: string,
  fallbackName?: string
): { name: string; mimeType: string; base64Data: string } | null {
  if (!mediaUrl || !mediaUrl.startsWith('/api/whatsapp/media/')) return null;
  try {
    const encodedName = mediaUrl.slice('/api/whatsapp/media/'.length);
    const rawName = decodeURIComponent(encodedName);
    if (!/^[a-zA-Z0-9._-]+$/.test(rawName)) return null;
    const resolvedPath = path.resolve(MEDIA_DIR, rawName);
    if (!resolvedPath.startsWith(MEDIA_DIR + path.sep)) return null;
    if (!fs.existsSync(resolvedPath)) return null;

    const stats = fs.statSync(resolvedPath);
    if (!stats.isFile() || stats.size === 0 || stats.size > 8 * 1024 * 1024) {
      return null;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeType =
      normalizeMimeType(fallbackMimeType) ||
      EXTENSION_MIME_MAP[ext] ||
      'application/octet-stream';
    const base64Data = fs.readFileSync(resolvedPath).toString('base64');
    return {
      name: fallbackName || rawName,
      mimeType,
      base64Data,
    };
  } catch (err) {
    console.warn('[Media reload from disk failed]', err);
    return null;
  }
}

async function downloadWhatsAppMedia(
  mediaId: string,
  accessToken: string
): Promise<{ base64Data: string; mimeType: string } | null> {
  try {
    const metaInfoRes = await fetch(
      `https://graph.facebook.com/${getEffectiveGraphApiVersion()}/${encodeURIComponent(mediaId)}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!metaInfoRes.ok) {
      const errText = await metaInfoRes.text().catch(() => '');
      console.warn('[WhatsApp Media metadata fetch failed]', metaInfoRes.status, errText.slice(0, 180));
      return null;
    }
    const info = (await metaInfoRes.json()) as { url?: string; mime_type?: string };
    if (!info.url) return null;

    const parsedUrl = new URL(info.url);
    if (parsedUrl.protocol !== 'https:' || !isAllowedMetaMediaHost(parsedUrl.hostname)) {
      console.warn('[Blocked unexpected media host]', parsedUrl.hostname);
      return null;
    }

    const mediaRes = await fetch(parsedUrl.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!mediaRes.ok) {
      console.warn('[WhatsApp Media binary download failed]', mediaRes.status);
      return null;
    }
    const arrayBuffer = await mediaRes.arrayBuffer();
    const base64Data = Buffer.from(arrayBuffer).toString('base64');
    return {
      base64Data,
      mimeType: info.mime_type || mediaRes.headers.get('content-type') || 'image/jpeg',
    };
  } catch (err) {
    console.error('[Media download error]', err);
    return null;
  }
}

function validatePhoneNumberId(raw?: string): {
  valid: boolean;
  cleaned: string;
  warning: string | null;
} {
  const cleaned = cleanEnvValue(raw);
  if (!cleaned) {
    return { valid: false, cleaned: '', warning: null };
  }
  if (/^\d{10,22}$/.test(cleaned)) {
    return { valid: true, cleaned, warning: null };
  }
  return {
    valid: false,
    cleaned,
    warning:
      'WHATSAPP_PHONE_NUMBER_ID must be the numeric Phone Number ID from Meta API Setup (e.g. 1422786037592220), not a formatted phone number.',
  };
}

function getEffectivePhoneNumberId(): {
  valid: boolean;
  cleaned: string;
  warning: string | null;
  source: 'dashboard' | 'env' | 'none';
} {
  if (store.phoneNumberIdOverride?.trim()) {
    const check = validatePhoneNumberId(store.phoneNumberIdOverride);
    return { ...check, source: 'dashboard' };
  }
  const envVal = cleanEnvValue(process.env.WHATSAPP_PHONE_NUMBER_ID);
  if (envVal) {
    const check = validatePhoneNumberId(envVal);
    return { ...check, source: 'env' };
  }
  return { valid: false, cleaned: '', warning: null, source: 'none' };
}

function formatMetaGraphError(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    const code = parsed.error?.code;
    const subcode = parsed.error?.error_subcode;
    const msg = parsed.error?.message || rawBody.slice(0, 220);

    if (code === 190) {
      return `Meta access token expired or invalid (code 190): ${msg}. Update WHATSAPP_ACCESS_TOKEN in Settings > Secrets.`;
    }
    if (code === 131047) {
      return `24-hour customer service window expired (code 131047): Meta only allows free-form replies within 24 hours of the student's last WhatsApp message.`;
    }
    if (code === 131030) {
      return `Recipient phone number is not in Meta's allowed test list (code 131030): add this number in Meta API Setup or use a production number.`;
    }
    if (code === 130429 || code === 80007 || code === 4 || code === 17) {
      return `Meta API rate limit reached (code ${code}): ${msg}.`;
    }
    if (code === 100 && subcode === 33) {
      return `Invalid Phone Number ID or missing messaging permission (code 100/33): ${msg}.`;
    }
    return `Graph API ${status} (code ${code ?? 'unknown'}): ${msg}`;
  } catch {
    return `Graph API ${status}: ${rawBody.slice(0, 220)}`;
  }
}

function isBusinessSelfNumber(normalizedDigits: string): boolean {
  if (!normalizedDigits) return false;
  if (normalizedDigits === BUSINESS_SELF_PHONE) return true;
  const verifiedBusinessDigits = store.lastVerification?.displayPhoneNumber?.replace(/\D/g, '');
  return Boolean(verifiedBusinessDigits && normalizedDigits === verifiedBusinessDigits);
}

async function sendWhatsAppTextMessage(
  toPhone: string,
  bodyText: string
): Promise<{
  status: 'sent' | 'simulated' | 'failed' | 'skipped_self';
  waMessageId?: string;
  error?: string;
}> {
  const normalizedRecipient = toPhone.replace(/\D/g, '');
  if (!normalizedRecipient) {
    return { status: 'failed', error: 'Recipient phone number is empty or invalid.' };
  }

  // Never send outbound Meta Graph API messages to our own business WhatsApp number
  if (isBusinessSelfNumber(normalizedRecipient)) {
    console.log(
      `[WhatsApp Graph API] Skipped outbound /messages call for own business number (${normalizedRecipient}).`
    );
    return { status: 'skipped_self' };
  }

  const token = cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN);
  const phoneIdCheck = getEffectivePhoneNumberId();

  if (!token || !phoneIdCheck.cleaned) {
    return { status: 'simulated' };
  }

  if (!phoneIdCheck.valid) {
    return {
      status: 'failed',
      error:
        phoneIdCheck.warning ||
        'Invalid WHATSAPP_PHONE_NUMBER_ID format. Use the numeric Phone Number ID from Meta.',
    };
  }

  try {
    const cleanCustomerText = bodyText.replace(/\s*\[HANDOFF_REQUIRED\]\s*/g, '').trim();
    const response = await fetch(
      `https://graph.facebook.com/${getEffectiveGraphApiVersion()}/${encodeURIComponent(phoneIdCheck.cleaned)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: normalizedRecipient,
          type: 'text',
          text: {
            preview_url: true,
            body: cleanCustomerText,
          },
        }),
      }
    );

    const rawBody = await response.text();
    if (!response.ok) {
      const friendlyError = formatMetaGraphError(response.status, rawBody);
      console.error('[WhatsApp Graph API send error]', response.status, friendlyError, rawBody);
      return {
        status: 'failed',
        error: friendlyError,
      };
    }

    let waMessageId: string | undefined;
    try {
      const parsed = JSON.parse(rawBody) as { messages?: Array<{ id?: string }> };
      waMessageId = parsed.messages?.[0]?.id;
    } catch {
      // Ignore parse failure if Graph API returned non-JSON 200
    }

    return { status: 'sent', waMessageId };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error sending WhatsApp message';
    console.error('[WhatsApp Graph API network error]', message);
    return { status: 'failed', error: message };
  }
}

const ALLOWED_OUTBOUND_MEDIA_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/3gpp',
  'audio/ogg',
  'audio/webm',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/amr',
  'audio/wav',
  'audio/x-wav',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/plain',
]);

async function transcodeAudioToOggOpus(
  inputBuffer: Buffer,
  sourceExt: string
): Promise<{ buffer: Buffer; mimeType: 'audio/ogg' } | null> {
  try {
    if (!fs.existsSync(MEDIA_DIR)) {
      fs.mkdirSync(MEDIA_DIR, { recursive: true });
    }
    const stamp = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const safeSrcExt = /^\.[a-z0-9]{1,8}$/.test(sourceExt) ? sourceExt : '.webm';
    const inputPath = path.resolve(MEDIA_DIR, `tmp-in-${stamp}${safeSrcExt}`);
    const outputPath = path.resolve(MEDIA_DIR, `tmp-out-${stamp}.ogg`);
    if (
      !inputPath.startsWith(MEDIA_DIR + path.sep) ||
      !outputPath.startsWith(MEDIA_DIR + path.sep)
    ) {
      return null;
    }

    fs.writeFileSync(inputPath, inputBuffer);
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-i', inputPath, '-vn', '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', '-application', 'voip', outputPath],
        { timeout: 20000 }
      );
      if (!fs.existsSync(outputPath)) return null;
      const outBuf = fs.readFileSync(outputPath);
      if (outBuf.length === 0) return null;
      return { buffer: outBuf, mimeType: 'audio/ogg' };
    } finally {
      try {
        if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
      } catch {
        // Ignore cleanup failure
      }
      try {
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  } catch (err) {
    console.warn('[ffmpeg voice transcode failed]', err);
    return null;
  }
}

async function uploadAndSendWhatsAppMedia(params: {
  toPhone: string;
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  mediaKind: 'image' | 'video' | 'audio' | 'document';
  isVoiceNote?: boolean;
  caption?: string;
}): Promise<{
  status: 'sent' | 'simulated' | 'failed' | 'skipped_self';
  waMessageId?: string;
  error?: string;
}> {
  const normalizedRecipient = params.toPhone.replace(/\D/g, '');
  if (!normalizedRecipient) {
    return { status: 'failed', error: 'Recipient phone number is empty or invalid.' };
  }

  if (isBusinessSelfNumber(normalizedRecipient)) {
    return { status: 'skipped_self' };
  }

  const token = cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN);
  const phoneIdCheck = getEffectivePhoneNumberId();
  if (!token || !phoneIdCheck.cleaned) {
    return { status: 'simulated' };
  }
  if (!phoneIdCheck.valid) {
    return {
      status: 'failed',
      error:
        phoneIdCheck.warning ||
        'Invalid WHATSAPP_PHONE_NUMBER_ID format. Use the numeric Phone Number ID from Meta.',
    };
  }

  try {
    const version = getEffectiveGraphApiVersion();
    const formData = new FormData();
    formData.append('messaging_product', 'whatsapp');
    formData.append('type', params.mimeType);
    const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
    formData.append('file', blob, params.fileName);

    const uploadRes = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(phoneIdCheck.cleaned)}/media`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      }
    );

    const uploadRaw = await uploadRes.text();
    if (!uploadRes.ok) {
      const friendlyError = formatMetaGraphError(uploadRes.status, uploadRaw);
      console.error('[WhatsApp Media upload error]', uploadRes.status, friendlyError);
      return { status: 'failed', error: friendlyError };
    }

    let mediaId: string | undefined;
    try {
      const parsed = JSON.parse(uploadRaw) as { id?: string };
      mediaId = parsed.id;
    } catch {
      mediaId = undefined;
    }
    if (!mediaId) {
      return { status: 'failed', error: 'Meta media upload did not return a media ID.' };
    }

    const cleanCaption = params.caption?.trim().slice(0, 1024);
    const messageBody: Record<string, unknown> = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizedRecipient,
      type: params.mediaKind,
    };

    if (params.mediaKind === 'image') {
      messageBody.image = {
        id: mediaId,
        ...(cleanCaption ? { caption: cleanCaption } : {}),
      };
    } else if (params.mediaKind === 'video') {
      messageBody.video = {
        id: mediaId,
        ...(cleanCaption ? { caption: cleanCaption } : {}),
      };
    } else if (params.mediaKind === 'audio') {
      messageBody.audio = {
        id: mediaId,
        ...(params.isVoiceNote ? { voice: true } : {}),
      };
    } else {
      messageBody.document = {
        id: mediaId,
        filename: params.fileName,
        ...(cleanCaption ? { caption: cleanCaption } : {}),
      };
    }

    const sendRes = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(phoneIdCheck.cleaned)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messageBody),
      }
    );

    const sendRaw = await sendRes.text();
    if (!sendRes.ok) {
      const friendlyError = formatMetaGraphError(sendRes.status, sendRaw);
      console.error('[WhatsApp Media send error]', sendRes.status, friendlyError);
      return { status: 'failed', error: friendlyError };
    }

    let waMessageId: string | undefined;
    try {
      const parsed = JSON.parse(sendRaw) as { messages?: Array<{ id?: string }> };
      waMessageId = parsed.messages?.[0]?.id;
    } catch {
      // Ignore non-JSON 200
    }
    return { status: 'sent', waMessageId };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error sending WhatsApp media';
    console.error('[WhatsApp Media network error]', message);
    return { status: 'failed', error: message };
  }
}

function buildAdminAlertText(params: {
  fromPhone: string;
  contactName: string;
  text: string;
  mediaKind?: string;
  attachmentName?: string;
  channel?: 'whatsapp' | 'website';
  visitorEmail?: string;
  visitorPhone?: string;
}): string {
  let senderLabel = '';
  if (params.channel === 'website') {
    const contactParts = [params.visitorEmail?.trim(), params.visitorPhone?.trim()].filter(Boolean);
    const contactSuffix = contactParts.length > 0 ? ` (${contactParts.join(' · ')})` : '';
    senderLabel = `${params.contactName?.trim() || 'Website Visitor'}${contactSuffix}`;
  } else {
    const cleanPhone = params.fromPhone.replace(/\D/g, '') || params.fromPhone;
    const hasRealName =
      Boolean(params.contactName?.trim()) &&
      params.contactName.replace(/\D/g, '') !== cleanPhone;
    senderLabel = hasRealName
      ? `${params.contactName.trim()} (+${cleanPhone})`
      : `+${cleanPhone}`;
  }

  let preview = params.text.trim();
  if (!preview) {
    if (params.mediaKind) {
      preview = params.attachmentName
        ? `[${params.mediaKind}: ${params.attachmentName}]`
        : `[${params.mediaKind}]`;
    } else if (params.attachmentName) {
      preview = `[File: ${params.attachmentName}]`;
    } else {
      preview = '[New message]';
    }
  }
  if (preview.length > 220) {
    preview = `${preview.slice(0, 217)}...`;
  }

  if (params.channel === 'website') {
    return `[Website Chat] New text arrived from ${senderLabel}:\n"${preview}"`;
  }
  return `New text arrived from ${senderLabel}:\n"${preview}"`;
}

async function notifyAdminOfNewMessage(params: {
  fromPhone: string;
  contactName: string;
  text: string;
  mediaKind?: string;
  attachmentName?: string;
  channel?: 'whatsapp' | 'website';
  visitorEmail?: string;
  visitorPhone?: string;
  forceEvenIfSameNumber?: boolean;
}): Promise<NonNullable<AdminNotificationSettings['lastAttempt']>> {
  const settings = store.adminNotification;
  const targetPhone = settings.phone.replace(/\D/g, '');
  const senderPhone =
    params.channel === 'website'
      ? params.visitorPhone?.replace(/\D/g, '') || params.fromPhone
      : params.fromPhone.replace(/\D/g, '') || params.fromPhone;
  const senderName = params.contactName?.trim() || senderPhone;
  const at = formatTimestamp();

  if (!targetPhone) {
    const result: NonNullable<AdminNotificationSettings['lastAttempt']> = {
      at,
      status: 'failed',
      recipientPhone: '',
      fromPhone: senderPhone,
      fromName: senderName,
      error: 'Admin alert phone number is not configured.',
    };
    store.adminNotification.lastAttempt = result;
    persistStore();
    return result;
  }

  // Prevent alert loop when the admin alert number itself texts the business bot
  if (
    !params.forceEvenIfSameNumber &&
    params.channel !== 'website' &&
    senderPhone === targetPhone
  ) {
    const result: NonNullable<AdminNotificationSettings['lastAttempt']> = {
      at,
      status: 'skipped_same_number',
      recipientPhone: targetPhone,
      fromPhone: senderPhone,
      fromName: senderName,
    };
    store.adminNotification.lastAttempt = result;
    persistStore();
    return result;
  }

  const alertBody = buildAdminAlertText(params);
  const delivery = await sendWhatsAppTextMessage(targetPhone, alertBody);
  const result: NonNullable<AdminNotificationSettings['lastAttempt']> = {
    at,
    status: delivery.status,
    recipientPhone: targetPhone,
    fromPhone: senderPhone,
    fromName: senderName,
    ...(delivery.error ? { error: delivery.error } : {}),
  };
  store.adminNotification.lastAttempt = result;
  persistStore();
  return result;
}

async function markWhatsAppMessageRead(messageId: string): Promise<boolean> {
  const token = cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN);
  const phoneIdCheck = getEffectivePhoneNumberId();
  if (!token || !phoneIdCheck.valid || !messageId || messageId.startsWith('wamid.test.')) {
    return false;
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${getEffectiveGraphApiVersion()}/${encodeURIComponent(phoneIdCheck.cleaned)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: messageId,
        }),
      }
    );
    return res.ok;
  } catch {
    // Non-critical read receipt
    return false;
  }
}

const DELIVERY_RANK: Record<string, number> = {
  simulated: 0,
  skipped_self: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

interface MetaStatusWebhookEntry {
  id?: string;
  status?: string;
  recipient_id?: string;
  errors?: Array<{ code?: number; title?: string; message?: string }>;
}

function applyWhatsAppStatusUpdates(statuses: MetaStatusWebhookEntry[]): number {
  let updatedCount = 0;
  for (const st of statuses) {
    const wamid = st.id?.trim();
    const rawStatus = st.status?.toLowerCase().trim();
    if (!wamid || !rawStatus) continue;

    let mappedStatus: 'sent' | 'delivered' | 'read' | 'failed' | null = null;
    if (rawStatus === 'sent') mappedStatus = 'sent';
    else if (rawStatus === 'delivered') mappedStatus = 'delivered';
    else if (rawStatus === 'read') mappedStatus = 'read';
    else if (rawStatus === 'failed') mappedStatus = 'failed';
    if (!mappedStatus) continue;

    const recipientDigits = st.recipient_id?.replace(/\D/g, '');
    const candidateConvs =
      recipientDigits && store.conversations[recipientDigits]
        ? [store.conversations[recipientDigits], ...Object.values(store.conversations)]
        : Object.values(store.conversations);

    const seenPhones = new Set<string>();
    for (const conv of candidateConvs) {
      if (seenPhones.has(conv.phone)) continue;
      seenPhones.add(conv.phone);

      const targetMsg = conv.messages.find(
        (m) => m.waMessageId === wamid || m.id === wamid
      );
      if (!targetMsg) continue;

      if (mappedStatus === 'failed') {
        const errInfo = st.errors?.[0];
        const errDetail =
          errInfo?.message || errInfo?.title || (errInfo?.code ? `Meta error ${errInfo.code}` : 'Delivery failed');
        if (targetMsg.deliveryStatus !== 'failed' || targetMsg.deliveryError !== errDetail) {
          targetMsg.deliveryStatus = 'failed';
          targetMsg.deliveryError = errDetail;
          updatedCount++;
        }
      } else {
        const currentRank = DELIVERY_RANK[targetMsg.deliveryStatus || 'sent'] ?? 0;
        const nextRank = DELIVERY_RANK[mappedStatus] ?? 0;
        if (nextRank > currentRank) {
          targetMsg.deliveryStatus = mappedStatus;
          if (targetMsg.deliveryError) {
            delete targetMsg.deliveryError;
          }
          updatedCount++;
        }
      }
      break;
    }
  }

  if (updatedCount > 0) {
    persistStore();
    broadcastSnapshot();
  }
  return updatedCount;
}

interface IncomingWhatsAppParams {
  messageId: string;
  fromPhone: string;
  contactName: string;
  text: string;
  attachment?: {
    name: string;
    mimeType: string;
    base64Data: string;
  };
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaKind?: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mediaDownloadFailed?: boolean;
  debounceMs?: number;
}

function buildHistoryForModel(
  conv: LiveConversation,
  latestAttachment?: IncomingWhatsAppParams['attachment']
): ChatApiRequest['messages'] {
  const recent = conv.messages
    .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'human_agent')
    .slice(-6);

  // Attach inline media bytes for up to the 2 most recent media messages so Gemini always
  // inspects the actual images/documents/audio/video sent in this burst or previous turn.
  let mediaAttachedCount = 0;
  const resolvedAttachments: Array<IncomingWhatsAppParams['attachment'] | undefined> = new Array(
    recent.length
  ).fill(undefined);

  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    if (m.role !== 'user') continue;
    if (mediaAttachedCount >= 2) break;

    if (i === recent.length - 1 && latestAttachment?.base64Data) {
      resolvedAttachments[i] = latestAttachment;
      mediaAttachedCount++;
    } else if (m.mediaUrl) {
      const loaded = loadMediaAttachmentFromDisk(m.mediaUrl, m.mediaMimeType, m.attachmentName);
      if (loaded) {
        resolvedAttachments[i] = loaded;
        mediaAttachedCount++;
      }
    }
  }

  return recent.map((m, idx) => {
    const resolvedAtt = resolvedAttachments[idx];
    let textForModel = m.text?.trim() || '';

    if (m.mediaDownloadFailed) {
      const note = `[System: client sent ${m.mediaKind || 'media'}${
        m.attachmentName ? ` "${m.attachmentName}"` : ''
      } but it failed to download. Do NOT pretend you saw it — set mediaRelevance="unreadable" and ask them to resend clearly.]`;
      textForModel = textForModel ? `${textForModel}\n${note}` : note;
    } else if (!textForModel && !resolvedAtt) {
      textForModel = m.mediaKind
        ? `[Client sent ${m.mediaKind}: ${m.attachmentName || 'media file'}]`
        : '[Media attachment]';
    }

    return {
      role: m.role === 'user' ? 'user' : 'assistant',
      text: textForModel,
      attachment: resolvedAtt,
    };
  });
}

function normalizeEmailAddress(raw: unknown): string | undefined {
  return normalizeBasicEmail(raw);
}

function extractEmailFromText(text?: string): string | undefined {
  if (!text) return undefined;
  const match = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.exec(text);
  if (!match) return undefined;
  return normalizeEmailAddress(match[0]);
}

function buildReturningClientContext(currentConv: LiveConversation): string | undefined {
  const email = normalizeEmailAddress(currentConv.visitorEmail);
  if (!email) return undefined;

  const priorChats = Object.values(store.conversations)
    .filter(
      (c) =>
        c.phone !== currentConv.phone &&
        normalizeEmailAddress(c.visitorEmail) === email
    )
    .sort((a, b) => (b.lastActiveAt || '').localeCompare(a.lastActiveAt || ''))
    .slice(0, 3);

  if (priorChats.length === 0) return undefined;

  const lines = priorChats.map((c, idx) => {
    const channelLabel = c.channel === 'website' ? 'Website' : 'WhatsApp';
    const subject = c.leadProfile?.subject || 'unspecified subject';
    const level = c.leadProfile?.academicLevel || 'unspecified level';
    const lastSnippet = [...c.messages]
      .reverse()
      .find((m) => m.text?.trim())
      ?.text?.trim()
      .slice(0, 140);
    const note = c.customInstructions?.trim()
      ? ` | Coordinator note: ${c.customInstructions.trim().slice(0, 140)}`
      : '';
    return `${idx + 1}) [${channelLabel} · ${c.lastActiveAt.slice(0, 10)}] Subject: ${subject}, Level: ${level}${
      lastSnippet ? ` | Last msg: "${lastSnippet}"` : ''
    }${note}`;
  });

  return `RETURNING CLIENT HISTORY FOR ${email} (${priorChats.length} prior conversation${
    priorChats.length > 1 ? 's' : ''
  }):\n${lines.join('\n')}\nUse this background naturally if relevant (do not mention internal coordinator notes verbatim).`;
}

async function generateAndSendConversationAiReply(
  phone: string,
  options?: {
    latestAttachment?: IncomingWhatsAppParams['attachment'];
    isProactiveFollowUp?: boolean;
  }
): Promise<{
  conversation: LiveConversation;
  replyMessage: LiveConversation['messages'][number];
}> {
  const existing = store.conversations[phone];
  if (!existing) {
    throw new Error('Conversation not found.');
  }

  const lastUserMsg = [...existing.messages].reverse().find((m) => m.role === 'user');
  const fallbackSourceText = lastUserMsg?.text || '';
  const lastHasMedia = Boolean(
    options?.latestAttachment || lastUserMsg?.mediaUrl || lastUserMsg?.mediaKind
  );

  try {
    const historyForModel = buildHistoryForModel(existing, options?.latestAttachment);
    const returningContext = buildReturningClientContext(existing);
    const combinedInstructions = [
      existing.customInstructions?.trim(),
      returningContext,
    ]
      .filter(Boolean)
      .join('\n\n');

    const aiResult = await generateAgentReply(
      store.config,
      historyForModel,
      existing.leadProfile,
      {
        chatInstructions: combinedInstructions || undefined,
        isProactiveFollowUp: options?.isProactiveFollowUp,
      }
    );

    const delivery =
      existing.channel === 'website'
        ? { status: 'delivered' as const, waMessageId: undefined, error: undefined }
        : await sendWhatsAppTextMessage(phone, aiResult.reply);

    const replyMessage: LiveConversation['messages'][number] = {
      id: `ai-${Date.now()}`,
      waMessageId: delivery.waMessageId,
      role: 'assistant',
      text: aiResult.reply,
      timestamp: formatTimestamp(),
      deliveryStatus: delivery.status,
      deliveryError: delivery.error,
      aiModelUsed: aiResult.modelUsed,
      handoffTriggered: aiResult.handoffRequired,
    };

    existing.messages.push(replyMessage);
    existing.lastActiveAt = new Date().toISOString();
    if (aiResult.leadProfile) {
      existing.leadProfile = aiResult.leadProfile;
    }

    if (aiResult.handoffRequired && !options?.isProactiveFollowUp) {
      existing.aiPaused = true;
      existing.handoffReason =
        aiResult.handoffReason || 'Escalation protocol triggered';

      const newTicket: EscalationTicket = {
        id: `ESC-${String(store.tickets.length + 1).padStart(3, '0')}`,
        createdAt: formatTimestamp(),
        clientPhone:
          existing.channel === 'website'
            ? existing.visitorPhone || existing.visitorEmail || phone
            : phone,
        clientName: existing.contactName,
        clientSummary:
          fallbackSourceText ||
          lastUserMsg?.attachmentName ||
          (lastUserMsg?.mediaKind
            ? `[${lastUserMsg.mediaKind}]`
            : existing.channel === 'website'
            ? 'Website chat inquiry'
            : 'WhatsApp inquiry'),
        reason: existing.handoffReason,
        language: existing.leadProfile?.language || 'English',
        status: 'Pending',
        transcript: existing.messages.map((m) => ({
          role: m.role,
          text: m.text || (m.attachmentName ? `[${m.mediaKind || 'file'}: ${m.attachmentName}]` : ''),
          timestamp: m.timestamp,
        })),
      };
      store.tickets.unshift(newTicket);
    }

    store.conversations[phone] = existing;
    persistStore();
    broadcastSnapshot();
    return { conversation: existing, replyMessage };
  } catch (err) {
    if (options?.isProactiveFollowUp) {
      throw err;
    }
    const errorMsg = err instanceof Error ? err.message : 'AI generation error';
    console.error('[Webhook AI error]', errorMsg);
    const fallbackReply = buildSmartFallbackReply(
      fallbackSourceText,
      store.config,
      existing.leadProfile,
      lastHasMedia
    );
    const delivery =
      existing.channel === 'website'
        ? { status: 'delivered' as const, waMessageId: undefined, error: undefined }
        : await sendWhatsAppTextMessage(phone, fallbackReply);
    const fallbackMessage: LiveConversation['messages'][number] = {
      id: `fallback-${Date.now()}`,
      waMessageId: delivery.waMessageId,
      role: 'assistant',
      text: fallbackReply,
      timestamp: formatTimestamp(),
      deliveryStatus: delivery.status,
      deliveryError: delivery.error,
      aiError: errorMsg,
    };
    existing.messages.push(fallbackMessage);
    existing.lastActiveAt = new Date().toISOString();
    store.conversations[phone] = existing;
    persistStore();
    broadcastSnapshot();
    return { conversation: existing, replyMessage: fallbackMessage };
  }
}

const pendingReplyTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleConversationAiReply(
  phone: string,
  delayMs: number,
  latestAttachment?: IncomingWhatsAppParams['attachment']
): void {
  const existingTimer = pendingReplyTimers.get(phone);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  const timer = setTimeout(() => {
    pendingReplyTimers.delete(phone);
    const conv = store.conversations[phone];
    if (!conv || conv.aiPaused) return;
    void generateAndSendConversationAiReply(phone, { latestAttachment }).catch((err) => {
      console.error('[Scheduled AI reply error]', err);
    });
  }, delayMs);
  pendingReplyTimers.set(phone, timer);
}

async function processIncomingWhatsAppMessage(params: IncomingWhatsAppParams): Promise<void> {
  const {
    messageId,
    contactName,
    text,
    attachment,
    mediaUrl,
    mediaMimeType,
    mediaKind,
    mediaDownloadFailed,
    debounceMs = 0,
  } = params;
  const fromPhone = params.fromPhone.replace(/\D/g, '') || params.fromPhone;
  if (!rememberMessageId(messageId)) return;

  const existing: LiveConversation = store.conversations[fromPhone] || {
    phone: fromPhone,
    contactName: contactName || fromPhone,
    lastActiveAt: new Date().toISOString(),
    aiPaused: false,
    handoffReason: null,
    leadProfile: {
      subject: null,
      academicLevel: null,
      goalTimeline: null,
      language: 'English',
      qualificationComplete: false,
    },
    messages: [],
  };

  existing.contactName = contactName || existing.contactName;
  if (!existing.visitorEmail && text) {
    const detectedEmail = extractEmailFromText(text);
    if (detectedEmail) {
      existing.visitorEmail = detectedEmail;
    }
  }
  existing.lastActiveAt = new Date().toISOString();
  const userMsg: LiveConversation['messages'][number] = {
    id: messageId,
    waMessageId: messageId,
    role: 'user',
    text: text || (mediaUrl || mediaKind ? '' : attachment ? `[Uploaded file: ${attachment.name}]` : ''),
    timestamp: formatTimestamp(),
    attachmentName: attachment?.name,
    mediaUrl,
    mediaMimeType,
    mediaKind,
    ...(mediaDownloadFailed ? { mediaDownloadFailed: true } : {}),
  };
  existing.messages.push(userMsg);

  store.conversations[fromPhone] = existing;
  persistStore();
  broadcastSnapshot();

  // Send WhatsApp alert to admin number (e.g. +923229524271) whenever a new message arrives
  if (store.adminNotification?.enabled) {
    try {
      await notifyAdminOfNewMessage({
        fromPhone,
        contactName: existing.contactName,
        text,
        mediaKind,
        attachmentName: attachment?.name,
      });
    } catch (err) {
      console.warn('[Admin WhatsApp alert error]', err);
    }
  }

  // Also trigger Web Push / Home-Screen popup notifications to subscribed coordinator devices
  void sendPushNotificationToAll({
    title: `WhatsApp · ${existing.contactName || '+' + fromPhone}`,
    body:
      text?.trim() ||
      (mediaKind === 'audio'
        ? 'Sent a voice message'
        : mediaKind
        ? `Sent ${mediaKind}`
        : attachment?.name
        ? `Sent file: ${attachment.name}`
        : 'New WhatsApp message'),
    url: `/?openChat=${encodeURIComponent(fromPhone)}&channel=whatsapp`,
    tag: `msg-${messageId}`,
    phone: fromPhone,
    channel: 'whatsapp',
  }).catch(() => {});

  const markedRead = await markWhatsAppMessageRead(messageId);
  if (markedRead) {
    userMsg.deliveryStatus = 'read';
    persistStore();
    broadcastSnapshot();
  }

  if (existing.aiPaused) {
    return;
  }

  // Wait briefly on live webhooks so multi-part bursts (e.g. photo + caption or multiple photos)
  // finish arriving before Gemini inspects all media and sends one cohesive reply.
  if (debounceMs > 0) {
    scheduleConversationAiReply(fromPhone, debounceMs, attachment);
    return;
  }

  await generateAndSendConversationAiReply(fromPhone, { latestAttachment: attachment });
}

function inspectAppSecretFormat(secret: string): string | null {
  if (!secret) return null;
  if (!/^[a-f0-9]{32}$/i.test(secret)) {
    return 'WHATSAPP_APP_SECRET does not match Meta’s 32-character hex App Secret format. Check Meta for Developers → App Settings → Basic → App Secret (click Show) — do not use your Verify Token or Access Token here.';
  }
  return null;
}

function verifyMetaSignature(req: Request): { ok: boolean; reason?: string } {
  const appSecret = cleanEnvValue(process.env.WHATSAPP_APP_SECRET);
  if (!appSecret) return { ok: true };

  const signatureHeader = req.header('x-hub-signature-256')?.trim().toLowerCase();
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!signatureHeader) {
    console.warn('[WhatsApp Webhook] Rejected POST: missing X-Hub-Signature-256 header.');
    return {
      ok: false,
      reason: 'Missing X-Hub-Signature-256 header on incoming POST request.',
    };
  }
  if (!rawBody) {
    console.warn('[WhatsApp Webhook] Rejected POST: missing raw request body.');
    return { ok: false, reason: 'Missing raw request body for HMAC verification.' };
  }

  const expected =
    'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex').toLowerCase();

  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    const formatWarn = inspectAppSecretFormat(appSecret);
    console.warn('[WhatsApp Webhook] Rejected POST: X-Hub-Signature-256 mismatch.');
    return {
      ok: false,
      reason:
        formatWarn ||
        'X-Hub-Signature-256 digest mismatch — verify WHATSAPP_APP_SECRET matches Meta App Settings > Basic > App Secret.',
    };
  }
  return { ok: true };
}

const app = express();
app.use(
  express.json({
    limit: '20mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

// Lightweight healthcheck endpoint for Dokploy / Docker / load balancers
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    dataDir: DATA_DIR,
  });
});

// Simulator chat endpoint
app.post('/api/chat', async (req, res) => {
  const body = req.body as ChatApiRequest;
  if (!body || !body.config || !Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({ error: 'Invalid chat request payload.' });
    return;
  }

  try {
    const parsed = await generateAgentReply(body.config, body.messages, body.currentLead);
    res.json(parsed);
  } catch (err: unknown) {
    const lastUserText =
      [...body.messages].reverse().find((m) => m.role === 'user')?.text || '';

    if (err instanceof GeminiApiError) {
      console.error(`[/api/chat ${err.code} (${err.status})]`, err.message);
      if (err.code === 'QUOTA_EXHAUSTED') {
        res.status(429).json({
          error: err.message,
          code: err.code,
          fallbackReply: buildSmartFallbackReply(lastUserText, body.config, body.currentLead),
        });
        return;
      }
      res.status(err.status).json({
        error: err.message,
        code: err.code,
      });
      return;
    }

    const message =
      err instanceof Error ? err.message : 'Unexpected server error calling Gemini API.';
    console.error('[/api/chat error]', message);
    res.status(500).json({ error: message });
  }
});

// Sync Knowledge Base config with server webhook agent
app.get('/api/config', (_req, res) => {
  res.json(store.config);
});

app.put('/api/config', (req, res) => {
  const body = req.body as Partial<KnowledgeBaseConfig>;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Invalid configuration object.' });
    return;
  }
  const sanitized: Partial<KnowledgeBaseConfig> = {};
  if (typeof body.agentName === 'string') sanitized.agentName = body.agentName;
  if (typeof body.businessName === 'string') sanitized.businessName = body.businessName;
  if (typeof body.website === 'string') sanitized.website = body.website;
  if (typeof body.coreServices === 'string') sanitized.coreServices = body.coreServices;
  if (typeof body.subjectsCovered === 'string') sanitized.subjectsCovered = body.subjectsCovered;
  if (typeof body.operatingHours === 'string') sanitized.operatingHours = body.operatingHours;
  if (typeof body.pricingPolicy === 'string') sanitized.pricingPolicy = body.pricingPolicy;
  if (typeof body.bookingLink === 'string') sanitized.bookingLink = body.bookingLink;
  if (typeof body.paymentMethods === 'string') sanitized.paymentMethods = body.paymentMethods;
  if (typeof body.additionalNotes === 'string') sanitized.additionalNotes = body.additionalNotes;
  if (typeof body.includeHandoffTag === 'boolean') {
    sanitized.includeHandoffTag = body.includeHandoffTag;
  }
  if (Array.isArray(body.faqItems)) {
    sanitized.faqItems = sanitizeFaqItems(body.faqItems);
  }

  store.config = { ...store.config, ...sanitized };
  persistStore();
  res.json(store.config);
});

async function verifyLiveMetaConnection(): Promise<WhatsAppVerifyResult> {
  const checkedAt = formatTimestamp();
  const token = cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN);
  const phoneIdCheck = getEffectivePhoneNumberId();

  if (!token) {
    return {
      connected: false,
      checkedAt,
      error: 'WHATSAPP_ACCESS_TOKEN is not configured in Settings > Secrets.',
    };
  }
  if (!phoneIdCheck.valid) {
    return {
      connected: false,
      checkedAt,
      error:
        phoneIdCheck.warning ||
        'Enter a valid numeric WhatsApp Phone Number ID first (e.g. 1422786037592220).',
    };
  }

  try {
    const url = `https://graph.facebook.com/${getEffectiveGraphApiVersion()}/${encodeURIComponent(
      phoneIdCheck.cleaned
    )}?fields=display_phone_number,verified_name,quality_rating`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const bodyText = await res.text();
    let parsed: {
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      error?: { message?: string };
    } = {};
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      // Non-JSON response
    }

    if (!res.ok) {
      return {
        connected: false,
        verifiedPhoneNumberId: phoneIdCheck.cleaned,
        checkedAt,
        error: formatMetaGraphError(res.status, bodyText),
      };
    }

    return {
      connected: true,
      verifiedPhoneNumberId: phoneIdCheck.cleaned,
      displayPhoneNumber: parsed.display_phone_number || undefined,
      verifiedName: parsed.verified_name || undefined,
      qualityRating: parsed.quality_rating || undefined,
      checkedAt,
    };
  } catch (err) {
    return {
      connected: false,
      verifiedPhoneNumberId: phoneIdCheck.cleaned,
      checkedAt,
      error: err instanceof Error ? err.message : 'Unable to reach Meta Graph API.',
    };
  }
}

function buildWhatsAppStatus(): WhatsAppConnectionStatus {
  const hasGeminiKey = Boolean(cleanEnvValue(process.env.GEMINI_API_KEY));
  const hasAccessToken = Boolean(cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN));
  const phoneIdCheck = getEffectivePhoneNumberId();
  const hasPhoneNumberId = Boolean(phoneIdCheck.cleaned);
  const hasVerifyToken = Boolean(cleanEnvValue(process.env.WHATSAPP_VERIFY_TOKEN));
  const cleanedAppSecret = cleanEnvValue(process.env.WHATSAPP_APP_SECRET);
  const hasAppSecret = Boolean(cleanedAppSecret);
  const appSecretFormatWarning = inspectAppSecretFormat(cleanedAppSecret);
  const hygiene = inspectEnvHygiene();

  // Ignore stale failed verification if the active Phone Number ID is now valid and changed
  let effectiveVerification = store.lastVerification;
  if (
    effectiveVerification &&
    !effectiveVerification.connected &&
    phoneIdCheck.valid &&
    effectiveVerification.verifiedPhoneNumberId !== phoneIdCheck.cleaned
  ) {
    effectiveVerification = null;
  }

  return {
    configured:
      hasGeminiKey &&
      hasAccessToken &&
      hasPhoneNumberId &&
      phoneIdCheck.valid &&
      hasVerifyToken,
    hasGeminiKey,
    hasAccessToken,
    hasPhoneNumberId,
    phoneNumberIdValid: phoneIdCheck.valid,
    phoneNumberIdWarning: phoneIdCheck.warning,
    activePhoneNumberId: phoneIdCheck.valid ? phoneIdCheck.cleaned : null,
    phoneNumberIdSource: phoneIdCheck.source,
    hasVerifyToken,
    hasAppSecret,
    appSecretFormatWarning,
    envHygieneClean: hygiene.clean,
    envHygieneIssues: hygiene.issues,
    webhookPath: '/api/whatsapp/webhook',
    graphApiVersion: getEffectiveGraphApiVersion(),
    lastVerification: effectiveVerification,
    recentWebhookEvents: store.webhookLogs || [],
    adminNotification: store.adminNotification,
    allowedWidgetOrigins: getConfiguredWidgetOrigins(),
  };
}

// WhatsApp Cloud API readiness status (never exposes private secrets)
app.get('/api/whatsapp/status', (_req, res) => {
  res.json(buildWhatsAppStatus());
});

// Update non-secret numeric WhatsApp Phone Number ID & Graph API version from dashboard, then auto-verify live connection
app.put('/api/whatsapp/phone-number-id', async (req, res) => {
  const { phoneNumberId, graphApiVersion } = req.body as {
    phoneNumberId?: string;
    graphApiVersion?: string;
  };

  if (typeof graphApiVersion === 'string') {
    if (!(ALLOWED_GRAPH_VERSIONS as readonly string[]).includes(graphApiVersion)) {
      res.status(400).json({ error: 'Unsupported Meta Graph API version.' });
      return;
    }
    store.graphApiVersionOverride = graphApiVersion;
  }

  if (typeof phoneNumberId === 'string') {
    const trimmed = phoneNumberId.trim();
    if (!trimmed) {
      store.phoneNumberIdOverride = undefined;
      store.lastVerification = null;
    } else {
      const check = validatePhoneNumberId(trimmed);
      if (!check.valid) {
        res.status(400).json({
          error:
            check.warning ||
            'Enter the numeric Phone Number ID (digits only, e.g. 1422786037592220).',
        });
        return;
      }
      store.phoneNumberIdOverride = check.cleaned;
    }
  }

  // Immediately verify live Meta Graph API connectivity when credentials are ready
  const effectivePhone = getEffectivePhoneNumberId();
  if (effectivePhone.valid && cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN)) {
    store.lastVerification = await verifyLiveMetaConnection();
  } else {
    store.lastVerification = null;
  }

  persistStore();
  res.json(buildWhatsAppStatus());
});

// Live Meta Graph API connection verification endpoint
app.post('/api/whatsapp/verify-connection', async (_req, res) => {
  store.lastVerification = await verifyLiveMetaConnection();
  persistStore();
  res.json(buildWhatsAppStatus());
});

// Configure WhatsApp alert notifications sent to coordinator phone when a new message arrives
app.put('/api/whatsapp/admin-notification', (req, res) => {
  const { enabled, phone } = req.body as { enabled?: boolean; phone?: string };

  if (typeof enabled === 'boolean') {
    store.adminNotification.enabled = enabled;
  }

  if (typeof phone === 'string') {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 18) {
      res.status(400).json({
        error: 'Enter a valid WhatsApp phone number with country code (e.g. 923229524271).',
      });
      return;
    }
    if (isBusinessSelfNumber(digits)) {
      res.status(400).json({
        error: 'Alert phone cannot be your own business WhatsApp number.',
      });
      return;
    }
    store.adminNotification.phone = digits;
  }

  persistStore();
  res.json(buildWhatsAppStatus());
});

// Send a manual test WhatsApp alert to the configured coordinator number
app.post('/api/whatsapp/admin-notification/test', async (_req, res) => {
  const result = await notifyAdminOfNewMessage({
    fromPhone: '447700900123',
    contactName: 'Sample Student',
    text: 'Test alert: a new WhatsApp message arrived in your studio.',
    forceEvenIfSameNumber: true,
  });
  res.json({ result, status: buildWhatsAppStatus() });
});

// Live conversations & escalation tickets
app.get('/api/whatsapp/conversations', (_req, res) => {
  const conversations = Object.values(store.conversations).sort((a, b) =>
    b.lastActiveAt.localeCompare(a.lastActiveAt)
  );
  res.json({ conversations, tickets: store.tickets });
});

// Server-Sent Events stream for real-time inbox updates
app.get('/api/whatsapp/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  sseClients.add(res);
  res.write(
    `event: snapshot\ndata: ${JSON.stringify({
      conversations: Object.values(store.conversations).sort((a, b) =>
        b.lastActiveAt.localeCompare(a.lastActiveAt)
      ),
      tickets: store.tickets,
    })}\n\n`
  );

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

// Helper to resolve either a website session ID (web-...) or normalized WhatsApp phone
function findConversationById(rawId?: string): LiveConversation | undefined {
  if (!rawId) return undefined;
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;
  if (store.conversations[trimmed]) return store.conversations[trimmed];
  const digits = trimmed.replace(/\D/g, '');
  if (digits && store.conversations[digits]) return store.conversations[digits];
  return undefined;
}

// Send manual human coordinator reply (text, image, video, document, or voice note) to WhatsApp or Website chat client
app.post('/api/whatsapp/reply', async (req, res) => {
  const { phone, text, attachment } = req.body as {
    phone?: string;
    text?: string;
    attachment?: {
      name?: string;
      mimeType?: string;
      base64Data?: string;
      isVoiceNote?: boolean;
    };
  };

  const trimmedText = typeof text === 'string' ? text.trim().slice(0, 3000) : '';
  const hasAttachment = Boolean(
    attachment &&
      typeof attachment.base64Data === 'string' &&
      attachment.base64Data.length > 0 &&
      typeof attachment.mimeType === 'string'
  );

  if (!phone?.trim() || (!trimmedText && !hasAttachment)) {
    res.status(400).json({ error: 'Conversation ID and message text or media attachment are required.' });
    return;
  }

  const conv = findConversationById(phone);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const replyId = `human-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  if (hasAttachment && attachment && typeof attachment.base64Data === 'string' && typeof attachment.mimeType === 'string') {
    const cleanMime = normalizeMimeType(attachment.mimeType);
    if (!ALLOWED_OUTBOUND_MEDIA_MIMES.has(cleanMime)) {
      res.status(400).json({
        error:
          'Unsupported file format. Supported: JPG, PNG, WebP, MP4, 3GP, OGG, WebM, MP3, M4A, AAC, WAV, PDF, DOCX, DOC, TXT.',
      });
      return;
    }
    if (attachment.base64Data.length > 16.5 * 1024 * 1024) {
      res.status(413).json({ error: 'Media file exceeds the 12 MB upload limit.' });
      return;
    }

    let rawBuffer = Buffer.from(attachment.base64Data, 'base64');
    if (rawBuffer.length === 0) {
      res.status(400).json({ error: 'Attached media file is empty.' });
      return;
    }
    if (rawBuffer.length > 12 * 1024 * 1024) {
      res.status(413).json({ error: 'Media file exceeds the 12 MB upload limit.' });
      return;
    }

    let finalMime = cleanMime;
    let finalName =
      typeof attachment.name === 'string' && attachment.name.trim()
        ? attachment.name.trim().slice(0, 120)
        : 'attachment';

    const mediaKind: 'image' | 'video' | 'audio' | 'document' = cleanMime.startsWith('image/')
      ? 'image'
      : cleanMime.startsWith('video/')
      ? 'video'
      : cleanMime.startsWith('audio/')
      ? 'audio'
      : 'document';

    const wantsVoiceNote = mediaKind === 'audio' && Boolean(attachment.isVoiceNote);

    // Meta WhatsApp Cloud API rejects audio/webm and requires audio/ogg (Opus) for native voice notes
    if (
      mediaKind === 'audio' &&
      (cleanMime === 'audio/webm' || (wantsVoiceNote && cleanMime !== 'audio/ogg'))
    ) {
      const srcExt = MIME_EXTENSION_MAP[cleanMime] || (cleanMime === 'audio/webm' ? '.webm' : '.bin');
      const transcoded = await transcodeAudioToOggOpus(rawBuffer, srcExt);
      if (transcoded) {
        rawBuffer = Buffer.from(transcoded.buffer);
        finalMime = transcoded.mimeType;
        finalName = finalName.replace(/\.[^.]+$/, '') + '.ogg';
      } else if (cleanMime === 'audio/webm') {
        res.status(400).json({
          error:
            'Could not convert browser WebM recording to OGG Opus (ffmpeg unavailable). Please upload an .ogg, .mp3, or .m4a audio file.',
        });
        return;
      }
    }

    const saved = saveIncomingMediaToDisk(
      replyId,
      finalMime,
      rawBuffer.toString('base64'),
      finalName
    );

    const delivery =
      conv.channel === 'website'
        ? { status: 'delivered' as const, waMessageId: undefined, error: undefined }
        : await uploadAndSendWhatsAppMedia({
            toPhone: conv.phone,
            buffer: rawBuffer,
            mimeType: finalMime,
            fileName: finalName,
            mediaKind,
            isVoiceNote: wantsVoiceNote && finalMime === 'audio/ogg',
            caption: mediaKind === 'audio' ? undefined : trimmedText || undefined,
          });

    conv.messages.push({
      id: replyId,
      waMessageId: delivery.waMessageId,
      role: 'human_agent',
      text: mediaKind === 'audio' ? '' : trimmedText,
      timestamp: formatTimestamp(),
      deliveryStatus: delivery.status,
      deliveryError: delivery.error,
      attachmentName: finalName,
      mediaUrl: saved?.mediaUrl,
      mediaMimeType: saved?.mediaMimeType || finalMime,
      mediaKind,
    });
    conv.lastActiveAt = new Date().toISOString();
    persistStore();
    broadcastSnapshot();
    res.json({ conversation: conv, delivery });
    return;
  }

  const delivery =
    conv.channel === 'website'
      ? { status: 'delivered' as const, waMessageId: undefined, error: undefined }
      : await sendWhatsAppTextMessage(conv.phone, trimmedText);

  conv.messages.push({
    id: replyId,
    waMessageId: delivery.waMessageId,
    role: 'human_agent',
    text: trimmedText,
    timestamp: formatTimestamp(),
    deliveryStatus: delivery.status,
    deliveryError: delivery.error,
  });
  conv.lastActiveAt = new Date().toISOString();
  persistStore();
  broadcastSnapshot();
  res.json({ conversation: conv, delivery });
});

// Serve saved incoming WhatsApp / Website media securely from DATA_DIR/media
app.get('/api/whatsapp/media/:fileName', (req, res) => {
  const rawName = req.params.fileName || '';
  if (!/^[a-zA-Z0-9._-]+$/.test(rawName)) {
    res.status(400).json({ error: 'Invalid media filename.' });
    return;
  }
  const resolvedPath = path.resolve(MEDIA_DIR, rawName);
  if (!resolvedPath.startsWith(MEDIA_DIR + path.sep)) {
    res.status(403).json({ error: 'Forbidden media path.' });
    return;
  }
  if (!fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const mime = EXTENSION_MIME_MAP[ext] || 'application/octet-stream';
  const safeInline =
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    mime === 'application/pdf';

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Type', mime);
  res.setHeader(
    'Content-Disposition',
    `${safeInline ? 'inline' : 'attachment'}; filename="${rawName}"`
  );
  res.sendFile(resolvedPath);
});

// Pause or resume AI auto-replies for a conversation
app.post('/api/whatsapp/toggle-ai', (req, res) => {
  const { phone, aiPaused } = req.body as { phone?: string; aiPaused?: boolean };
  if (!phone?.trim() || typeof aiPaused !== 'boolean') {
    res.status(400).json({ error: 'Conversation ID and aiPaused boolean are required.' });
    return;
  }
  const conv = findConversationById(phone);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  conv.aiPaused = aiPaused;
  if (!aiPaused) {
    conv.handoffReason = null;
  }
  persistStore();
  broadcastSnapshot();
  res.json({ conversation: conv });
});

// Save or clear per-chat custom Gemini instructions for a specific student/conversation
app.put('/api/whatsapp/conversations/:phone/instructions', (req, res) => {
  const conv = findConversationById(req.params.phone);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const { instructions } = req.body as { instructions?: unknown };
  if (typeof instructions !== 'string') {
    res.status(400).json({ error: 'Instructions must be a string.' });
    return;
  }

  const cleaned = instructions.trim().slice(0, 2000);
  if (cleaned) {
    conv.customInstructions = cleaned;
    conv.customInstructionsUpdatedAt = formatTimestamp();
  } else {
    delete conv.customInstructions;
    delete conv.customInstructionsUpdatedAt;
  }

  persistStore();
  broadcastSnapshot();
  res.json({ conversation: conv });
});

// Immediately generate and send a proactive follow-up using this chat's Gemini instructions
app.post('/api/whatsapp/conversations/:phone/ai-followup', async (req, res) => {
  const conv = findConversationById(req.params.phone);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const { instructions } = req.body as { instructions?: unknown };
  if (typeof instructions === 'string') {
    const cleaned = instructions.trim().slice(0, 2000);
    if (cleaned) {
      conv.customInstructions = cleaned;
      conv.customInstructionsUpdatedAt = formatTimestamp();
    } else {
      delete conv.customInstructions;
      delete conv.customInstructionsUpdatedAt;
    }
    persistStore();
  }

  if (!conv.customInstructions?.trim()) {
    res.status(400).json({
      error: 'Add chat-specific instructions first so Gemini knows what to follow up about.',
    });
    return;
  }

  try {
    const result = await generateAndSendConversationAiReply(conv.phone, {
      isProactiveFollowUp: true,
    });
    res.json(result);
  } catch (err) {
    const status = err instanceof GeminiApiError ? err.status : 500;
    const message =
      err instanceof Error ? err.message : 'Unable to generate AI follow-up right now.';
    res.status(status).json({ error: message });
  }
});

// ============================================================================
// Embeddable Website Chat Widget (/widget.js) & Secured /api/webchat/* Routes
// ============================================================================

const DEFAULT_WIDGET_ORIGINS = [
  'https://university-tutors.com',
  'https://www.university-tutors.com',
];

function getConfiguredWidgetOrigins(): string[] {
  const raw = cleanEnvValue(process.env.ALLOWED_WIDGET_ORIGINS);
  const origins = new Set<string>(DEFAULT_WIDGET_ORIGINS);
  if (raw) {
    for (const part of raw.split(',')) {
      const cleaned = part.trim().replace(/\/+$/, '');
      if (/^https?:\/\/[^/\s]+$/i.test(cleaned)) {
        origins.add(cleaned.toLowerCase());
      }
    }
  }
  const appUrl = cleanEnvValue(process.env.APP_URL);
  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin.toLowerCase());
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return Array.from(origins);
}

function getRequestOrigin(req: Request): string {
  const proto = (req.header('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

function isAllowedWidgetOrigin(origin: string | undefined, req: Request): boolean {
  if (!origin) return true; // Same-origin or direct non-browser calls
  const normalized = origin.trim().replace(/\/+$/, '').toLowerCase();
  const selfOrigin = getRequestOrigin(req).toLowerCase();
  if (selfOrigin && normalized === selfOrigin) return true;
  return getConfiguredWidgetOrigins().includes(normalized);
}

const webchatRateBuckets = new Map<string, number[]>();
const WEBCHAT_RATE_WINDOW_MS = 60_000;
const WEBCHAT_RATE_MAX = 40;

const webchatSessionRateBuckets = new Map<string, number[]>();
const WEBCHAT_SESSION_RATE_WINDOW_MS = 60_000;
const WEBCHAT_SESSION_RATE_MAX = 15;

function getClientIp(req: Request): string {
  return (req.header('x-forwarded-for') || req.socket.remoteAddress || 'unknown')
    .split(',')[0]
    .trim();
}

function checkWebchatSessionRateLimit(req: Request): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const recent = (webchatSessionRateBuckets.get(ip) || []).filter(
    (ts) => now - ts < WEBCHAT_SESSION_RATE_WINDOW_MS
  );
  if (recent.length >= WEBCHAT_SESSION_RATE_MAX) {
    webchatSessionRateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  webchatSessionRateBuckets.set(ip, recent);
  if (webchatSessionRateBuckets.size > 1000) {
    const firstKey = webchatSessionRateBuckets.keys().next().value;
    if (firstKey) webchatSessionRateBuckets.delete(firstKey);
  }
  return true;
}

function checkWebchatRateLimit(req: Request): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const recent = (webchatRateBuckets.get(ip) || []).filter(
    (ts) => now - ts < WEBCHAT_RATE_WINDOW_MS
  );
  if (recent.length >= WEBCHAT_RATE_MAX) {
    webchatRateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  webchatRateBuckets.set(ip, recent);
  if (webchatRateBuckets.size > 1000) {
    const firstKey = webchatRateBuckets.keys().next().value;
    if (firstKey) webchatRateBuckets.delete(firstKey);
  }
  return true;
}

function applyWebchatCors(req: Request, res: Response): boolean {
  const origin = req.header('origin');
  if (origin) {
    if (!isAllowedWidgetOrigin(origin, req)) {
      res.status(403).json({ error: 'Origin not allowed for website chat widget.' });
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  return true;
}

function verifyWebchatSessionToken(sessionId: string, req: Request): boolean {
  const expected = store.webchatTokens[sessionId];
  if (!expected) return false;
  const authHeader = req.header('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const provided = match?.[1]?.trim() || '';
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sanitizeWebchatPageUrl(raw?: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim().slice(0, 400));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid URL
  }
  return undefined;
}

function toPublicWebchatConversation(conv: LiveConversation) {
  return {
    sessionId: conv.phone,
    contactName: conv.contactName,
    visitorEmail: conv.visitorEmail,
    messages: conv.messages.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      timestamp: m.timestamp,
      mediaUrl: m.mediaUrl,
      mediaKind: m.mediaKind,
      attachmentName: m.attachmentName,
    })),
  };
}

const ALLOWED_WEBCHAT_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

// Serve self-contained Shadow-DOM chat widget script for university-tutors.com
app.get('/widget.js', (req, res) => {
  const studioOrigin = getRequestOrigin(req) || cleanEnvValue(process.env.APP_URL);
  const js = buildEmbeddableWidgetScript({
    brandName: store.config.businessName || 'University-Tutors',
    agentName: store.config.agentName || 'Sara',
    studioOrigin,
  });
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.send(js);
});

app.options('/api/webchat/*', (req, res) => {
  if (!applyWebchatCors(req, res)) return;
  res.sendStatus(204);
});

// Create a new authenticated website visitor chat session
app.post('/api/webchat/session', async (req, res) => {
  if (!applyWebchatCors(req, res)) return;
  if (!checkWebchatRateLimit(req) || !checkWebchatSessionRateLimit(req)) {
    res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
    return;
  }

  const body = (req.body || {}) as {
    name?: unknown;
    email?: unknown;
    visitorPhone?: unknown;
    pageUrl?: unknown;
  };
  const emailCheck = await validateVisitorEmail(body.email);
  if (!emailCheck.ok || !emailCheck.email) {
    res.status(400).json({
      error: emailCheck.error || 'Please enter a valid, active email address.',
      ...(emailCheck.suggestion ? { suggestion: emailCheck.suggestion } : {}),
    });
    return;
  }
  const visitorEmail = emailCheck.email;

  const sessionId = `web-${crypto.randomBytes(8).toString('hex')}`;
  const sessionToken = crypto.randomBytes(24).toString('hex');

  const contactName =
    typeof body.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : visitorEmail.split('@')[0].slice(0, 80) || `Website Visitor #${sessionId.slice(-4).toUpperCase()}`;
  const visitorPhone =
    typeof body.visitorPhone === 'string' && body.visitorPhone.trim()
      ? body.visitorPhone.trim().slice(0, 30)
      : undefined;
  const pageUrl = sanitizeWebchatPageUrl(body.pageUrl);

  const conv: LiveConversation = {
    phone: sessionId,
    channel: 'website',
    contactName,
    visitorEmail,
    visitorPhone,
    pageUrl,
    lastActiveAt: new Date().toISOString(),
    aiPaused: false,
    handoffReason: null,
    leadProfile: {
      subject: null,
      academicLevel: null,
      goalTimeline: null,
      language: 'English',
      qualificationComplete: false,
    },
    messages: [],
  };

  store.conversations[sessionId] = conv;
  store.webchatTokens[sessionId] = sessionToken;
  persistStore();

  res.status(201).json({
    sessionId,
    sessionToken,
    conversation: toPublicWebchatConversation(conv),
  });
});

// Poll current messages for an authenticated website chat session
app.get('/api/webchat/session/:sessionId', (req, res) => {
  if (!applyWebchatCors(req, res)) return;
  const sessionId = (req.params.sessionId || '').trim();
  if (!/^web-[a-f0-9]{16}$/.test(sessionId)) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  if (!verifyWebchatSessionToken(sessionId, req)) {
    res.status(401).json({ error: 'Unauthorized chat session.' });
    return;
  }
  const conv = store.conversations[sessionId];
  if (!conv || conv.channel !== 'website') {
    res.status(404).json({ error: 'Chat session not found.' });
    return;
  }
  res.json({ conversation: toPublicWebchatConversation(conv) });
});

// Receive a visitor message from university-tutors.com widget and reply via Sara AI
app.post('/api/webchat/messages', async (req, res) => {
  if (!applyWebchatCors(req, res)) return;
  if (!checkWebchatRateLimit(req)) {
    res.status(429).json({ error: 'Too many messages. Please wait a moment.' });
    return;
  }

  const body = (req.body || {}) as {
    sessionId?: unknown;
    text?: unknown;
    name?: unknown;
    email?: unknown;
    visitorPhone?: unknown;
    pageUrl?: unknown;
    attachment?: {
      name?: unknown;
      mimeType?: unknown;
      base64Data?: unknown;
    };
  };

  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!/^web-[a-f0-9]{16}$/.test(sessionId)) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  if (!verifyWebchatSessionToken(sessionId, req)) {
    res.status(401).json({ error: 'Unauthorized chat session.' });
    return;
  }

  const conv = store.conversations[sessionId];
  if (!conv || conv.channel !== 'website') {
    res.status(404).json({ error: 'Chat session not found.' });
    return;
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 3000) : '';
  const rawAtt = body.attachment;
  const hasAttachment = Boolean(
    rawAtt &&
      typeof rawAtt.base64Data === 'string' &&
      rawAtt.base64Data.length > 0 &&
      typeof rawAtt.mimeType === 'string'
  );

  if (!text && !hasAttachment) {
    res.status(400).json({ error: 'Message text or attachment is required.' });
    return;
  }

  if (typeof body.name === 'string' && body.name.trim()) {
    conv.contactName = body.name.trim().slice(0, 80);
  }
  const emailBodyCheck = await validateVisitorEmail(body.email, { skipNetwork: true });
  if (emailBodyCheck.ok && emailBodyCheck.email && !conv.visitorEmail) {
    conv.visitorEmail = emailBodyCheck.email;
  }
  if (!conv.visitorEmail && text) {
    const detectedEmail = extractEmailFromText(text);
    if (detectedEmail) {
      conv.visitorEmail = detectedEmail;
    }
  }
  if (typeof body.visitorPhone === 'string' && body.visitorPhone.trim()) {
    conv.visitorPhone = body.visitorPhone.trim().slice(0, 30);
  }
  const safePageUrl = sanitizeWebchatPageUrl(body.pageUrl);
  if (safePageUrl) {
    conv.pageUrl = safePageUrl;
  }

  const messageId = `webmsg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  let normalizedAttachment: IncomingWhatsAppParams['attachment'];
  let mediaUrl: string | undefined;
  let mediaMimeType: string | undefined;
  let mediaKind: IncomingWhatsAppParams['mediaKind'];

  if (hasAttachment && rawAtt && typeof rawAtt.base64Data === 'string' && typeof rawAtt.mimeType === 'string') {
    const cleanMime = normalizeMimeType(rawAtt.mimeType);
    if (!ALLOWED_WEBCHAT_UPLOAD_MIMES.has(cleanMime)) {
      res.status(400).json({
        error: 'Unsupported file type. Please upload JPG, PNG, WebP, GIF, PDF, DOCX, or TXT.',
      });
      return;
    }
    if (rawAtt.base64Data.length > 11 * 1024 * 1024) {
      res.status(413).json({ error: 'Uploaded file exceeds the 8 MB limit.' });
      return;
    }
    const attName =
      typeof rawAtt.name === 'string' && rawAtt.name.trim()
        ? rawAtt.name.trim().slice(0, 120)
        : 'website-upload';
    normalizedAttachment = {
      name: attName,
      mimeType: cleanMime,
      base64Data: rawAtt.base64Data,
    };
    mediaKind = cleanMime.startsWith('image/') ? 'image' : 'document';
    const saved = saveIncomingMediaToDisk(messageId, cleanMime, rawAtt.base64Data, attName);
    if (saved) {
      mediaUrl = saved.mediaUrl;
      mediaMimeType = saved.mediaMimeType;
    }
  }

  conv.messages.push({
    id: messageId,
    role: 'user',
    text: text || (mediaUrl ? '' : normalizedAttachment ? `[Uploaded file: ${normalizedAttachment.name}]` : ''),
    timestamp: formatTimestamp(),
    attachmentName: normalizedAttachment?.name,
    mediaUrl,
    mediaMimeType,
    mediaKind,
  });
  conv.lastActiveAt = new Date().toISOString();
  store.conversations[sessionId] = conv;
  persistStore();
  broadcastSnapshot();

  // Notify coordinator WhatsApp alert number (+923229524271) on new website message
  if (store.adminNotification?.enabled) {
    void notifyAdminOfNewMessage({
      fromPhone: sessionId,
      contactName: conv.contactName,
      text,
      mediaKind,
      attachmentName: normalizedAttachment?.name,
      channel: 'website',
      visitorEmail: conv.visitorEmail,
      visitorPhone: conv.visitorPhone,
    }).catch((err) => {
      console.warn('[Website chat admin alert error]', err);
    });
  }

  // Trigger Web Push / Home-Screen popup notification to subscribed devices
  void sendPushNotificationToAll({
    title: `Website · ${conv.contactName || 'Visitor'}`,
    body:
      text?.trim() ||
      (normalizedAttachment?.name ? `Sent file: ${normalizedAttachment.name}` : 'New website message'),
    url: `/?openChat=${encodeURIComponent(sessionId)}&channel=website`,
    tag: `msg-${messageId}`,
    phone: sessionId,
    channel: 'website',
  }).catch(() => {});

  if (!conv.aiPaused) {
    await generateAndSendConversationAiReply(sessionId, {
      latestAttachment: normalizedAttachment,
    });
  }

  res.json({ conversation: toPublicWebchatConversation(store.conversations[sessionId]) });
});

// Simulate a website visitor chat message from inside Coordinator Studio
app.post('/api/webchat/test-incoming', async (req, res) => {
  const { name, email, visitorPhone, pageUrl, text } = req.body as {
    name?: string;
    email?: string;
    visitorPhone?: string;
    pageUrl?: string;
    text?: string;
  };
  if (!text?.trim()) {
    res.status(400).json({ error: 'Test website message text is required.' });
    return;
  }

  const sessionId = `web-${crypto.randomBytes(8).toString('hex')}`;
  const sessionToken = crypto.randomBytes(24).toString('hex');
  const resolvedEmail =
    normalizeEmailAddress(email) || extractEmailFromText(text);
  const conv: LiveConversation = {
    phone: sessionId,
    channel: 'website',
    contactName: name?.trim().slice(0, 80) || 'Website Student',
    visitorEmail: resolvedEmail,
    visitorPhone: visitorPhone?.trim().slice(0, 30) || undefined,
    pageUrl: sanitizeWebchatPageUrl(pageUrl) || 'https://university-tutors.com/',
    lastActiveAt: new Date().toISOString(),
    aiPaused: false,
    handoffReason: null,
    leadProfile: {
      subject: null,
      academicLevel: null,
      goalTimeline: null,
      language: 'English',
      qualificationComplete: false,
    },
    messages: [
      {
        id: `webmsg-${Date.now()}`,
        role: 'user',
        text: text.trim().slice(0, 3000),
        timestamp: formatTimestamp(),
      },
    ],
  };

  store.conversations[sessionId] = conv;
  store.webchatTokens[sessionId] = sessionToken;
  persistStore();
  broadcastSnapshot();

  await generateAndSendConversationAiReply(sessionId);
  res.json({ ok: true, conversation: store.conversations[sessionId] });
});

// Real-time AI Tutor Chat Room Message endpoint for Tutor Chat Rooms view
app.post('/api/tutor-chat/message', async (req, res) => {
  const { roomId, studentName, subject, message, history } = req.body as {
    roomId?: string;
    studentName?: string;
    subject?: string;
    message?: string;
    history?: Array<{ role: 'student' | 'tutor'; text: string }>;
  };

  if (!message?.trim()) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }

  try {
    const chatMessages = (history || []).map((m) => ({
      id: `msg-${Math.random()}`,
      role: m.role === 'student' ? ('user' as const) : ('assistant' as const),
      text: m.text,
      timestamp: formatTimestamp(),
    }));

    chatMessages.push({
      id: `msg-${Math.random()}`,
      role: 'user',
      text: message.trim(),
      timestamp: formatTimestamp(),
    });

    const lead: LeadProfile = {
      subject: subject || null,
      academicLevel: null,
      goalTimeline: null,
      language: 'English',
      qualificationComplete: false,
    };

    const aiResult = await generateAgentReply(store.config, chatMessages, lead, {
      chatInstructions: `You are chatting with ${studentName || 'Student'} regarding ${subject || 'their academic task'}. Act strictly as an expert human academic tutor. Never mention Sara and never reveal you are an AI.`,
    });

    res.json({ reply: aiResult.reply });
  } catch {
    res.json({
      reply: `Please wait for 1 minute, I will get back shortly. If you are genuinely looking for support please let us know.\n\nCreate your account on our official portal today:\n\n👉 *https://university-tutors.com/auth*\n\n┌─────────────────────────────┐\n│  *PORTAL SERVICES:*          │\n│  ✔ Create Requests Instantly │\n│  ✔ Submit Your Tasks Easily  │\n│  ✔ Track Your Task Live      │\n│  ✔ Talk With Tutor Anytime   │\n└─────────────────────────────┘\n\n🔒 *100% Secure & Confidential Platform*`,
    });
  }
});

function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const flattened = raw.replace(/\r\n|\r|\n/g, ' ').trim();
  const safe = /^[=+\-@\t]/.test(flattened) ? `'${flattened}` : flattened;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Update or save client email / name metadata from inside Coordinator Studio
app.put('/api/whatsapp/conversations/:phone/contact', (req, res) => {
  const conv = findConversationById(req.params.phone || '');
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const body = (req.body || {}) as {
    email?: unknown;
    contactName?: unknown;
    visitorPhone?: unknown;
  };

  if (body.email !== undefined) {
    const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
    if (!rawEmail) {
      conv.visitorEmail = undefined;
    } else {
      const normalized = normalizeEmailAddress(rawEmail);
      if (!normalized) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      conv.visitorEmail = normalized;
    }
  }

  if (typeof body.contactName === 'string' && body.contactName.trim()) {
    conv.contactName = body.contactName.trim().slice(0, 80);
  }
  if (typeof body.visitorPhone === 'string') {
    conv.visitorPhone = body.visitorPhone.trim().slice(0, 30) || undefined;
  }

  store.conversations[conv.phone] = conv;
  persistStore();
  broadcastSnapshot();
  res.json({ ok: true, conversation: conv });
});

// Export tracked client leads as CSV (Website, WhatsApp, or All)
app.get('/api/clients/export.csv', (req, res) => {
  const channelParam = typeof req.query.channel === 'string' ? req.query.channel : 'all';
  const allConvs = Object.values(store.conversations).sort((a, b) =>
    (b.lastActiveAt || '').localeCompare(a.lastActiveAt || '')
  );

  const filtered = allConvs.filter((c) => {
    if (channelParam === 'website') return c.channel === 'website';
    if (channelParam === 'whatsapp') return c.channel !== 'website';
    return true;
  });

  // Count how many sessions share each email so coordinators can spot repeat visitors in CSV
  const emailVisitCounts = new Map<string, number>();
  for (const c of allConvs) {
    const em = normalizeEmailAddress(c.visitorEmail);
    if (em) {
      emailVisitCounts.set(em, (emailVisitCounts.get(em) || 0) + 1);
    }
  }

  const headers = [
    'Channel',
    'Session / Phone ID',
    'Client Name',
    'Email',
    'WhatsApp / Phone',
    'Chats With Same Email',
    'Subject',
    'Academic Level',
    'Goal & Timeline',
    'Language',
    'AI Status',
    'Custom Instructions',
    'Message Count',
    'Last Active (ISO)',
    'Source Page URL',
  ];

  const rows = [headers.map(sanitizeCsvCell).join(',')];
  for (const conv of filtered) {
    const em = normalizeEmailAddress(conv.visitorEmail);
    const sameEmailCount = em ? emailVisitCounts.get(em) || 1 : '';
    const row = [
      conv.channel === 'website' ? 'Website' : 'WhatsApp',
      conv.phone,
      conv.contactName,
      conv.visitorEmail || '',
      conv.channel === 'website' ? conv.visitorPhone || '' : `+${conv.phone}`,
      sameEmailCount,
      conv.leadProfile?.subject || '',
      conv.leadProfile?.academicLevel || '',
      conv.leadProfile?.goalTimeline || '',
      conv.leadProfile?.language || 'English',
      conv.aiPaused ? 'Human Takeover' : 'AI Auto-Reply',
      conv.customInstructions || '',
      conv.messages.length,
      conv.lastActiveAt,
      conv.pageUrl || '',
    ];
    rows.push(row.map(sanitizeCsvCell).join(','));
  }

  const fileName =
    channelParam === 'website'
      ? 'university-tutors-website-clients.csv'
      : channelParam === 'whatsapp'
      ? 'university-tutors-whatsapp-clients.csv'
      : 'university-tutors-all-clients.csv';

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send('\uFEFF' + rows.join('\r\n'));
});

// Web Push Notifications (Desktop + Android + iOS Home Screen PWA)
app.get('/api/push/status', (_req, res) => {
  const keys = ensureVapidKeys();
  res.json({
    supported: true,
    publicKey: keys.publicKey,
    subscriberCount: (store.pushSubscriptions || []).length,
  });
});

app.post('/api/push/subscribe', (req, res) => {
  const body = (req.body || {}) as {
    subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    deviceLabel?: unknown;
  };
  const sub = body.subscription;
  const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
  const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

  if (!endpoint || !p256dh || !auth || !isValidPushEndpoint(endpoint)) {
    res.status(400).json({ error: 'Valid HTTPS Web Push subscription is required.' });
    return;
  }

  const deviceLabel =
    typeof body.deviceLabel === 'string' && body.deviceLabel.trim()
      ? body.deviceLabel.trim().slice(0, 80)
      : 'Browser Device';

  const existingList = (store.pushSubscriptions || []).filter((s) => s.endpoint !== endpoint);
  existingList.push({
    endpoint,
    keys: { p256dh, auth },
    deviceLabel,
    createdAt: new Date().toISOString(),
  });
  store.pushSubscriptions = existingList.slice(-30);
  persistStore();
  res.json({ ok: true, subscriberCount: store.pushSubscriptions.length });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const endpoint =
    typeof (req.body as { endpoint?: unknown })?.endpoint === 'string'
      ? ((req.body as { endpoint: string }).endpoint || '').trim()
      : '';
  if (endpoint) {
    store.pushSubscriptions = (store.pushSubscriptions || []).filter((s) => s.endpoint !== endpoint);
    persistStore();
  }
  res.json({ ok: true, subscriberCount: (store.pushSubscriptions || []).length });
});

app.post('/api/push/send', async (req, res) => {
  const body = (req.body || {}) as { title?: unknown; body?: unknown; url?: unknown };
  const title =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 100)
      : 'Coordinator Studio';
  const message =
    typeof body.body === 'string' && body.body.trim()
      ? body.body.trim().slice(0, 240)
      : '';
  if (!message) {
    res.status(400).json({ error: 'Notification message text is required.' });
    return;
  }
  const safeUrl =
    typeof body.url === 'string' && body.url.startsWith('/') ? body.url.slice(0, 200) : '/';

  const result = await sendPushNotificationToAll({
    title,
    body: message,
    url: safeUrl,
    tag: `manual-${Date.now()}`,
  });
  res.json({
    ok: true,
    delivered: result.delivered,
    failed: result.failed,
    subscriberCount: (store.pushSubscriptions || []).length,
  });
});

// Toggle escalation ticket status
app.post('/api/whatsapp/tickets/:id/toggle', (req, res) => {
  const ticketId = req.params.id;
  const ticket = store.tickets.find((t) => t.id === ticketId);
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  ticket.status = ticket.status === 'Pending' ? 'Resolved' : 'Pending';
  persistStore();
  broadcastSnapshot();
  res.json({ ticket });
});

// Simulate an inbound WhatsApp Cloud API event for testing end-to-end
app.post('/api/whatsapp/test-incoming', async (req, res) => {
  const { phone, contactName, text, attachment } = req.body as {
    phone?: string;
    contactName?: string;
    text?: string;
    attachment?: {
      name?: string;
      mimeType?: string;
      base64Data?: string;
    };
  };
  const hasAttachment = Boolean(attachment?.base64Data && attachment?.mimeType);
  if (!text?.trim() && !hasAttachment) {
    res.status(400).json({ error: 'Test message text or attachment is required.' });
    return;
  }

  const targetPhone =
    (phone || DEFAULT_EXTERNAL_TEST_PHONE).replace(/\D/g, '') || DEFAULT_EXTERNAL_TEST_PHONE;
  const targetName = contactName?.trim() || 'Test WhatsApp Client';
  const messageId = `wamid.test.${Date.now()}`;

  let normalizedAttachment: IncomingWhatsAppParams['attachment'];
  let mediaUrl: string | undefined;
  let mediaMimeType: string | undefined;
  let mediaKind: IncomingWhatsAppParams['mediaKind'];

  if (hasAttachment && attachment?.base64Data && attachment?.mimeType) {
    const cleanMime = normalizeMimeType(attachment.mimeType);
    const attName = attachment.name?.trim() || 'test-upload';
    normalizedAttachment = {
      name: attName,
      mimeType: cleanMime,
      base64Data: attachment.base64Data,
    };
    mediaKind = cleanMime.startsWith('image/')
      ? 'image'
      : cleanMime.startsWith('video/')
      ? 'video'
      : cleanMime.startsWith('audio/')
      ? 'audio'
      : 'document';
    const saved = saveIncomingMediaToDisk(messageId, cleanMime, attachment.base64Data, attName);
    if (saved) {
      mediaUrl = saved.mediaUrl;
      mediaMimeType = saved.mediaMimeType;
    }
  }

  await processIncomingWhatsAppMessage({
    messageId,
    fromPhone: targetPhone,
    contactName: targetName,
    text: text?.trim() || '',
    attachment: normalizedAttachment,
    mediaUrl,
    mediaMimeType,
    mediaKind,
    debounceMs: 0,
  });

  res.json({ ok: true, conversation: store.conversations[targetPhone] });
});

// Meta WhatsApp Cloud API Webhook Verification (plain text challenge or HTTP 403)
const handleWhatsAppWebhookGet = (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token =
    typeof req.query['hub.verify_token'] === 'string'
      ? req.query['hub.verify_token'].trim()
      : '';
  const challenge = typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';
  const expectedToken = cleanEnvValue(process.env.WHATSAPP_VERIFY_TOKEN);

  if (mode === 'subscribe' && expectedToken && token === expectedToken) {
    recordWebhookEvent('GET', 200, 'verify_ok', 'Meta webhook challenge verified successfully.');
    res.status(200).type('text/plain').send(challenge);
    return;
  }
  console.warn('[WhatsApp Webhook] GET verification failed (mode or verify_token mismatch).');
  recordWebhookEvent(
    'GET',
    403,
    'verify_failed',
    'Verify token mismatch or invalid hub.mode — check WHATSAPP_VERIFY_TOKEN matches Meta.'
  );
  res.sendStatus(403);
};

// Meta WhatsApp Cloud API Incoming Messages Webhook
const handleWhatsAppWebhookPost = async (req: Request, res: Response) => {
  const sigCheck = verifyMetaSignature(req);
  if (!sigCheck.ok) {
    recordWebhookEvent(
      'POST',
      403,
      'signature_mismatch',
      sigCheck.reason ||
        'Rejected X-Hub-Signature-256 mismatch — verify WHATSAPP_APP_SECRET matches Meta App Settings > Basic > App Secret.'
    );
    res.sendStatus(403);
    return;
  }

  const payload = req.body as {
    object?: string;
    entry?: Array<{
      changes?: Array<{
        value?: {
          contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
          statuses?: Array<MetaStatusWebhookEntry>;
          messages?: Array<{
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
            button?: { text?: string };
            interactive?: {
              button_reply?: { title?: string };
              list_reply?: { title?: string };
            };
            image?: { id?: string; caption?: string; mime_type?: string };
            sticker?: { id?: string; mime_type?: string };
            video?: { id?: string; caption?: string; mime_type?: string };
            audio?: { id?: string; mime_type?: string };
            document?: { id?: string; caption?: string; filename?: string; mime_type?: string };
          }>;
        };
      }>;
    }>;
  };

  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    recordWebhookEvent('POST', 200, 'ignored', `Ignored non-WhatsApp payload (${payload?.object || 'unknown'}).`);
    res.sendStatus(200);
    return;
  }

  let messageCount = 0;
  let statusCount = 0;
  let statusUpdatesApplied = 0;
  const senderPhones: string[] = [];
  const allStatuses: MetaStatusWebhookEntry[] = [];

  for (const entry of payload.entry) {
    for (const change of entry.changes || []) {
      const value = change.value;
      if (value?.messages?.length) {
        messageCount += value.messages.length;
        for (const m of value.messages) {
          if (m.from) senderPhones.push(`+${m.from.replace(/\D/g, '')}`);
        }
      }
      if (value?.statuses?.length) {
        statusCount += value.statuses.length;
        allStatuses.push(...value.statuses);
      }
    }
  }

  if (allStatuses.length > 0) {
    statusUpdatesApplied = applyWhatsAppStatusUpdates(allStatuses);
  }

  if (messageCount === 0) {
    recordWebhookEvent(
      'POST',
      200,
      'statuses_only',
      statusCount > 0
        ? `Processed ${statusCount} status receipt(s) (${statusUpdatesApplied} message(s) updated).`
        : 'Received empty WhatsApp webhook event.'
    );
    res.sendStatus(200);
    return;
  }

  recordWebhookEvent(
    'POST',
    200,
    'messages_received',
    `Received ${messageCount} incoming message(s) from ${senderPhones.join(', ') || 'unknown'}.`
  );

  const accessToken = cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN);
  const isServerlessCloudRun = Boolean(process.env.K_SERVICE);

  // On always-on Docker / Dokploy containers, acknowledge Meta immediately with HTTP 200
  // and process messages asynchronously right after. On Cloud Run (K_SERVICE set), wait briefly
  // before ending the HTTP response so CPU stays allocated during processing.
  if (!isServerlessCloudRun) {
    res.sendStatus(200);
  }

  const processAll = (async () => {
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value;
        if (!value?.messages?.length) continue;

        const contactsMap = new Map<string, string>();
        for (const c of value.contacts || []) {
          if (c.wa_id && c.profile?.name) {
            contactsMap.set(c.wa_id, c.profile.name);
          }
        }

        for (const msg of value.messages) {
          if (!msg.id || !msg.from) continue;

          const contactName = contactsMap.get(msg.from) || msg.from;
          let text = '';
          let attachment: IncomingWhatsAppParams['attachment'];
          let mediaUrl: string | undefined;
          let mediaMimeType: string | undefined;
          let mediaKind: IncomingWhatsAppParams['mediaKind'];
          let mediaDownloadFailed = false;

          if (msg.type === 'text' && msg.text?.body) {
            text = msg.text.body;
          } else if (msg.type === 'button' && msg.button?.text) {
            text = msg.button.text;
          } else if (msg.type === 'interactive') {
            text =
              msg.interactive?.button_reply?.title ||
              msg.interactive?.list_reply?.title ||
              '[Interactive selection]';
          } else if (msg.type === 'image' && msg.image?.id) {
            text = msg.image.caption || '';
            mediaKind = 'image';
            if (accessToken) {
              const media = await downloadWhatsAppMedia(msg.image.id, accessToken);
              if (media) {
                const cleanMime = normalizeMimeType(msg.image.mime_type || media.mimeType) || 'image/jpeg';
                attachment = {
                  name: 'whatsapp-image',
                  mimeType: cleanMime,
                  base64Data: media.base64Data,
                };
                const saved = saveIncomingMediaToDisk(msg.id, cleanMime, media.base64Data);
                if (saved) {
                  mediaUrl = saved.mediaUrl;
                  mediaMimeType = saved.mediaMimeType;
                }
              } else {
                mediaDownloadFailed = true;
              }
            } else {
              mediaDownloadFailed = true;
            }
          } else if (msg.type === 'sticker' && msg.sticker?.id) {
            mediaKind = 'sticker';
            if (accessToken) {
              const media = await downloadWhatsAppMedia(msg.sticker.id, accessToken);
              if (media) {
                const cleanMime = normalizeMimeType(msg.sticker.mime_type || media.mimeType) || 'image/webp';
                attachment = {
                  name: 'whatsapp-sticker',
                  mimeType: cleanMime,
                  base64Data: media.base64Data,
                };
                const saved = saveIncomingMediaToDisk(msg.id, cleanMime, media.base64Data);
                if (saved) {
                  mediaUrl = saved.mediaUrl;
                  mediaMimeType = saved.mediaMimeType;
                }
              } else {
                mediaDownloadFailed = true;
              }
            } else {
              mediaDownloadFailed = true;
            }
          } else if (msg.type === 'video' && msg.video?.id) {
            text = msg.video.caption || '';
            mediaKind = 'video';
            if (accessToken) {
              const media = await downloadWhatsAppMedia(msg.video.id, accessToken);
              if (media) {
                const cleanMime = normalizeMimeType(msg.video.mime_type || media.mimeType) || 'video/mp4';
                attachment = {
                  name: 'whatsapp-video',
                  mimeType: cleanMime,
                  base64Data: media.base64Data,
                };
                const saved = saveIncomingMediaToDisk(msg.id, cleanMime, media.base64Data);
                if (saved) {
                  mediaUrl = saved.mediaUrl;
                  mediaMimeType = saved.mediaMimeType;
                }
              } else {
                mediaDownloadFailed = true;
              }
            } else {
              mediaDownloadFailed = true;
            }
          } else if (msg.type === 'audio' && msg.audio?.id) {
            mediaKind = 'audio';
            if (accessToken) {
              const media = await downloadWhatsAppMedia(msg.audio.id, accessToken);
              if (media) {
                const cleanMime = normalizeMimeType(msg.audio.mime_type || media.mimeType) || 'audio/ogg';
                attachment = {
                  name: 'whatsapp-audio',
                  mimeType: cleanMime,
                  base64Data: media.base64Data,
                };
                const saved = saveIncomingMediaToDisk(msg.id, cleanMime, media.base64Data);
                if (saved) {
                  mediaUrl = saved.mediaUrl;
                  mediaMimeType = saved.mediaMimeType;
                }
              } else {
                mediaDownloadFailed = true;
              }
            } else {
              mediaDownloadFailed = true;
            }
          } else if (msg.type === 'document' && msg.document?.id) {
            text = msg.document.caption || '';
            mediaKind = 'document';
            const docFilename = msg.document.filename || 'whatsapp-document';
            if (accessToken) {
              const media = await downloadWhatsAppMedia(msg.document.id, accessToken);
              if (media) {
                const resolvedMime =
                  normalizeMimeType(msg.document.mime_type || media.mimeType) ||
                  'application/octet-stream';
                attachment = {
                  name: docFilename,
                  mimeType: resolvedMime,
                  base64Data: media.base64Data,
                };
                const saved = saveIncomingMediaToDisk(
                  msg.id,
                  resolvedMime,
                  media.base64Data,
                  docFilename
                );
                if (saved) {
                  mediaUrl = saved.mediaUrl;
                  mediaMimeType = saved.mediaMimeType;
                }
              } else {
                mediaDownloadFailed = true;
              }
            } else {
              mediaDownloadFailed = true;
            }
          } else {
            text = `[Unsupported WhatsApp message type: ${msg.type || 'unknown'}]`;
          }

          await processIncomingWhatsAppMessage({
            messageId: msg.id,
            fromPhone: msg.from,
            contactName,
            text,
            attachment,
            mediaUrl,
            mediaMimeType,
            mediaKind,
            mediaDownloadFailed,
            debounceMs: isServerlessCloudRun ? 0 : 2000,
          });
        }
      }
    }
  })().catch((err) => {
    console.error('[WhatsApp Webhook processing error]', err);
  });

  if (isServerlessCloudRun) {
    await Promise.race([
      processAll,
      new Promise<void>((resolve) => setTimeout(resolve, 16000)),
    ]);

    if (!res.headersSent) {
      res.sendStatus(200);
    }
  }
};

// Register both /api/webhook and /api/whatsapp/webhook BEFORE the SPA fallback
app.get('/api/webhook', handleWhatsAppWebhookGet);
app.post('/api/webhook', handleWhatsAppWebhookPost);
app.get('/api/whatsapp/webhook', handleWhatsAppWebhookGet);
app.post('/api/whatsapp/webhook', handleWhatsAppWebhookPost);

function logRuntimeEnvStatus() {
  const vars = [
    'GEMINI_API_KEY',
    'WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_VERIFY_TOKEN',
    'WHATSAPP_APP_SECRET',
    'APP_URL',
    'PORT',
    'DATA_DIR',
    'NODE_ENV',
  ] as const;

  const summary = vars
    .map((key) => `${key}=${cleanEnvValue(process.env[key]) ? 'set' : 'missing'}`)
    .join(', ');
  console.log(`[Runtime Env Presence] ${summary}`);
}

async function startServer() {
  // Prevent any unmatched /api/* route from falling through to the React SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Server listening on http://0.0.0.0:${PORT} (NODE_ENV=${process.env.NODE_ENV || 'development'}, DATA_DIR=${DATA_DIR})`
    );
    logRuntimeEnvStatus();
  });
}

startServer();
