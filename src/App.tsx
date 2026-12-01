import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BookOpen,
  FlaskConical,
  Globe,
  Maximize2,
  Menu,
  MessageSquare,
  Minimize2,
  Plus,
  PlusSquare,
  Settings,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { LiveInboxView } from './components/LiveInboxView';
import {
  WebsiteChatsView,
  type TestWebsiteMessagePayload,
} from './components/WebsiteChatsView';
import { SimulatorView } from './components/SimulatorView';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { EscalationsView } from './components/EscalationsView';
import { WhatsAppSetupView } from './components/WhatsAppSetupView';
import { TutorChatSimulator } from './components/TutorChatSimulator';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useBrowserPush } from './hooks/useBrowserPush';
import { DEFAULT_KB_CONFIG } from './utils/promptBuilder';
import { evaluateWhatsAppCompliance, formatTimeNow } from './utils/whatsappFormatter';
import {
  playIncomingNotificationSound,
  unlockNotificationAudio,
} from './utils/notificationSound';
import type {
  ChatApiResponse,
  ChatAttachment,
  ChatMessage,
  EscalationTicket,
  KnowledgeBaseConfig,
  LeadProfile,
  LiveConversation,
  ReplyMediaAttachment,
  WhatsAppConnectionStatus,
} from './types/agent';

type WorkspaceTab =
  | 'inbox'
  | 'webchat'
  | 'simulator'
  | 'knowledge'
  | 'escalations'
  | 'setup'
  | 'tutoring';

interface IncomingPopupAlert {
  id: string;
  phone: string;
  channel: 'whatsapp' | 'website';
  contactName: string;
  subtitle: string;
  text: string;
  timestamp: string;
}

const STORAGE_KB_KEY = 'wa_coordinator_kb_v1';
const STORAGE_SOUND_KEY = 'wa_studio_sound_v1';

function createInitialGreeting(config: KnowledgeBaseConfig): ChatMessage {
  const greeting = `Hey! I'm ${config.agentName} from ${config.businessName}. What are you working on today?`;
  return {
    id: 'msg-welcome',
    role: 'assistant',
    text: greeting,
    timestamp: formatTimeNow(),
    compliance: evaluateWhatsAppCompliance(greeting),
  };
}

const INITIAL_LEAD: LeadProfile = {
  subject: null,
  academicLevel: null,
  goalTimeline: null,
  language: 'English',
  qualificationComplete: false,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('inbox');
  const [isStudioFullscreen, setIsStudioFullscreen] = useState(false);

  const [config, setConfig] = useState<KnowledgeBaseConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KB_KEY);
      if (saved) return { ...DEFAULT_KB_CONFIG, ...JSON.parse(saved) };
    } catch {
      // Fallback to default
    }
    return DEFAULT_KB_CONFIG;
  });

  const [liveConversations, setLiveConversations] = useState<LiveConversation[]>([]);
  const [serverTickets, setServerTickets] = useState<EscalationTicket[]>([]);
  const [simTickets, setSimTickets] = useState<EscalationTicket[]>([]);
  const [waStatus, setWaStatus] = useState<WhatsAppConnectionStatus | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    createInitialGreeting(config),
  ]);
  const [leadProfile, setLeadProfile] = useState<LeadProfile>(INITIAL_LEAD);
  const [handoffActive, setHandoffActive] = useState(false);
  const [handoffReason, setHandoffReason] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [focusedPhone, setFocusedPhone] = useState<string | null>(null);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [iosInstallOpen, setIosInstallOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SOUND_KEY);
      if (saved !== null) return saved === 'true';
    } catch {
      // Default to enabled
    }
    return true;
  });
  const [incomingAlerts, setIncomingAlerts] = useState<IncomingPopupAlert[]>([]);

  const pwaInstall = usePWAInstall();
  const browserPush = useBrowserPush();

  const soundEnabledRef = useRef(soundEnabled);
  const browserPushRef = useRef(browserPush);
  const seenUserMessageIdsRef = useRef<Set<string>>(new Set());
  const initialConversationsHydratedRef = useRef(false);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    browserPushRef.current = browserPush;
  }, [browserPush]);

  // Deep-link from Push Notification click (?openChat=...&channel=...) or Service Worker postMessage
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const chatId = params.get('openChat');
    const channel = params.get('channel');
    if (chatId) {
      setFocusedPhone(chatId);
      setActiveTab(channel === 'website' ? 'webchat' : 'inbox');
      setMobileThreadOpen(true);
      params.delete('openChat');
      params.delete('channel');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; phone?: string; channel?: string } | null;
      if (data?.type === 'OPEN_CHAT' && data.phone) {
        setFocusedPhone(data.phone);
        setActiveTab(data.channel === 'website' ? 'webchat' : 'inbox');
        setMobileThreadOpen(true);
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, []);

  // Unlock Web Audio on first user interaction so incoming text chimes play reliably
  useEffect(() => {
    const handleFirstInteraction = () => {
      unlockNotificationAudio();
    };
    window.addEventListener('pointerdown', handleFirstInteraction, { once: true });
    window.addEventListener('keydown', handleFirstInteraction, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstInteraction);
      window.removeEventListener('keydown', handleFirstInteraction);
    };
  }, []);

  const dismissIncomingAlert = useCallback((id: string) => {
    setIncomingAlerts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem(STORAGE_SOUND_KEY, String(next));
    } catch {
      // Ignore storage error
    }
    if (next) {
      unlockNotificationAudio();
      playIncomingNotificationSound();
    }
  };

  const handleOpenAlertThread = (alert: IncomingPopupAlert) => {
    setFocusedPhone(alert.phone);
    setActiveTab(alert.channel === 'website' ? 'webchat' : 'inbox');
    dismissIncomingAlert(alert.id);
  };

  const processIncomingSnapshotAlerts = useCallback(
    (conversations: LiveConversation[], isInitialLoad: boolean) => {
      const newlyArrived: IncomingPopupAlert[] = [];

      for (const conv of conversations) {
        const channel: 'whatsapp' | 'website' =
          conv.channel === 'website' ? 'website' : 'whatsapp';
        for (const msg of conv.messages || []) {
          if (msg.role !== 'user') continue;
          if (!seenUserMessageIdsRef.current.has(msg.id)) {
            seenUserMessageIdsRef.current.add(msg.id);
            if (!isInitialLoad && initialConversationsHydratedRef.current) {
              newlyArrived.push({
                id: msg.id,
                phone: conv.phone,
                channel,
                contactName: conv.contactName || conv.phone,
                subtitle:
                  channel === 'website'
                    ? conv.visitorEmail || 'university-tutors.com'
                    : `+${conv.phone.replace(/^\+/, '')}`,
                text:
                  msg.text ||
                  (msg.attachmentName
                    ? `Sent file: ${msg.attachmentName}`
                    : msg.mediaKind === 'image'
                    ? 'Sent a photo'
                    : msg.mediaKind === 'video'
                    ? 'Sent a video'
                    : msg.mediaKind === 'audio'
                    ? 'Sent a voice note'
                    : msg.mediaKind === 'sticker'
                    ? 'Sent a sticker'
                    : msg.mediaKind === 'document'
                    ? 'Sent a document'
                    : 'New message'),
                timestamp: msg.timestamp || formatTimeNow(),
              });
            }
          }
        }
      }

      if (isInitialLoad || !initialConversationsHydratedRef.current) {
        initialConversationsHydratedRef.current = true;
        return;
      }

      if (newlyArrived.length > 0) {
        if (soundEnabledRef.current) {
          playIncomingNotificationSound();
        }
        // Fallback browser notification when tab is backgrounded and PushManager isn't already delivering background push
        if (
          typeof document !== 'undefined' &&
          document.visibilityState !== 'visible' &&
          browserPushRef.current.permission === 'granted' &&
          !browserPushRef.current.isSubscribed
        ) {
          for (const item of newlyArrived) {
            void browserPushRef.current.showBrowserNotification({
              title: `${item.contactName} (${item.channel === 'website' ? 'Website' : 'WhatsApp'})`,
              body: item.text,
              tag: `msg-${item.id}`,
            });
          }
        }
        setIncomingAlerts((prev) => [...newlyArrived, ...prev].slice(0, 3));
        for (const item of newlyArrived) {
          window.setTimeout(() => {
            setIncomingAlerts((prev) => prev.filter((a) => a.id !== item.id));
          }, 7000);
        }
      }
    },
    []
  );

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp/status');
      if (res.ok) {
        const data = (await res.json()) as WhatsAppConnectionStatus;
        setWaStatus(data);
      }
    } catch {
      // Non-blocking status check
    }
  }, []);

  useEffect(() => {
    void refreshStatus();

    // Load initial server-persisted config & live conversations
    void (async () => {
      try {
        const [cfgRes, convRes] = await Promise.all([
          fetch('/api/config'),
          fetch('/api/whatsapp/conversations'),
        ]);
        if (cfgRes.ok) {
          const serverCfg = (await cfgRes.json()) as KnowledgeBaseConfig;
          setConfig(serverCfg);
          localStorage.setItem(STORAGE_KB_KEY, JSON.stringify(serverCfg));
        }
        if (convRes.ok) {
          const data = (await convRes.json()) as {
            conversations: LiveConversation[];
            tickets: EscalationTicket[];
          };
          const convs = data.conversations || [];
          processIncomingSnapshotAlerts(convs, true);
          setLiveConversations(convs);
          setServerTickets(data.tickets || []);
        }
      } catch {
        // Fallback silently on network hiccup
      }
    })();

    // Subscribe to real-time SSE updates from incoming WhatsApp Cloud webhooks
    const eventSource = new EventSource('/api/whatsapp/events');
    eventSource.addEventListener('snapshot', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as {
          conversations: LiveConversation[];
          tickets: EscalationTicket[];
        };
        const convs = parsed.conversations || [];
        processIncomingSnapshotAlerts(convs, false);
        setLiveConversations(convs);
        setServerTickets(parsed.tickets || []);
      } catch {
        // Ignore malformed event
      }
    });

    return () => {
      eventSource.close();
    };
  }, [refreshStatus, processIncomingSnapshotAlerts]);

  const handleResetChat = () => {
    setMessages([createInitialGreeting(config)]);
    setLeadProfile(INITIAL_LEAD);
    setHandoffActive(false);
    setHandoffReason(null);
    setErrorMessage(null);
    setActiveTab('simulator');
  };

  const handleUpdateConfig = async (next: KnowledgeBaseConfig) => {
    setConfig(next);
    try {
      localStorage.setItem(STORAGE_KB_KEY, JSON.stringify(next));
      await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
    } catch {
      // Saved locally even if server sync fails temporarily
    }
    if (messages.length === 1 && messages[0].id === 'msg-welcome') {
      setMessages([createInitialGreeting(next)]);
    }
  };

  const handleToggleTicketStatus = async (id: string) => {
    const isServerTicket = serverTickets.some((t) => t.id === id);
    if (isServerTicket) {
      await fetch(`/api/whatsapp/tickets/${encodeURIComponent(id)}/toggle`, {
        method: 'POST',
      });
      return;
    }
    setSimTickets((prev) =>
      prev.map((t) =>
        t.id === id
          ? { ...t, status: t.status === 'Pending' ? 'Resolved' : 'Pending' }
          : t
      )
    );
  };

  const handleSendManualReply = async (
    phone: string,
    text: string,
    attachment?: ReplyMediaAttachment
  ) => {
    const res = await fetch('/api/whatsapp/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, text, attachment }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Unable to send reply.');
    }
  };

  const handleToggleAiPause = async (phone: string, aiPaused: boolean) => {
    await fetch('/api/whatsapp/toggle-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, aiPaused }),
    });
  };

  const handleSaveChatInstructions = async (phone: string, instructions: string) => {
    const res = await fetch(
      `/api/whatsapp/conversations/${encodeURIComponent(phone)}/instructions`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instructions }),
      }
    );
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Failed to save chat instructions.');
    }
  };

  const handleTriggerAiFollowUp = async (phone: string, instructions: string) => {
    const res = await fetch(
      `/api/whatsapp/conversations/${encodeURIComponent(phone)}/ai-followup`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instructions }),
      }
    );
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Failed to send AI follow-up.');
    }
  };

  const handleSaveClientContact = async (phoneOrSessionId: string, email: string) => {
    const res = await fetch(
      `/api/whatsapp/conversations/${encodeURIComponent(phoneOrSessionId)}/contact`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      }
    );
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Failed to save client email.');
    }
  };

  const handleSavePhoneNumberId = async (
    phoneNumberId: string,
    graphApiVersion?: string
  ) => {
    const res = await fetch('/api/whatsapp/phone-number-id', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumberId, graphApiVersion }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Failed to save Phone Number ID.');
    }
    setWaStatus(payload as WhatsAppConnectionStatus);
  };

  const handleVerifyConnection = async () => {
    const res = await fetch('/api/whatsapp/verify-connection', {
      method: 'POST',
    });
    if (res.ok) {
      const payload = (await res.json()) as WhatsAppConnectionStatus;
      setWaStatus(payload);
    }
  };

  const handleSaveAdminNotification = async (enabled: boolean, phone: string) => {
    const res = await fetch('/api/whatsapp/admin-notification', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, phone }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Failed to save WhatsApp alert settings.');
    }
    setWaStatus(payload as WhatsAppConnectionStatus);
  };

  const handleTestAdminNotification = async () => {
    const res = await fetch('/api/whatsapp/admin-notification/test', {
      method: 'POST',
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Failed to send test WhatsApp alert.');
    }
    if (payload?.status) {
      setWaStatus(payload.status as WhatsAppConnectionStatus);
    }
    return payload?.result;
  };

  const handleTriggerTestIncoming = async (
    phone: string,
    contactName: string,
    text: string
  ) => {
    const res = await fetch('/api/whatsapp/test-incoming', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, contactName, text }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload?.error || 'Webhook test failed.');
    }
  };

  const handleTriggerTestWebsiteMessage = async (
    payload: TestWebsiteMessagePayload
  ): Promise<string | null> => {
    const res = await fetch('/api/webchat/test-incoming', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: payload.visitorName,
        email: payload.visitorEmail,
        visitorPhone: payload.visitorPhone,
        pageUrl: payload.pageUrl,
        text: payload.text,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || 'Website chat test failed.');
    }
    return typeof data?.conversation?.phone === 'string'
      ? data.conversation.phone
      : typeof data?.sessionId === 'string'
      ? data.sessionId
      : null;
  };

  const handleSendMessage = async (text: string, attachment?: ChatAttachment) => {
    setErrorMessage(null);
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      text,
      timestamp: formatTimeNow(),
      attachment,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setIsSending(true);

    try {
      const apiMessages = nextMessages.map((m) => {
        let base64Data: string | undefined;
        if (m.attachment?.dataUrl) {
          const commaIdx = m.attachment.dataUrl.indexOf(',');
          base64Data =
            commaIdx >= 0 ? m.attachment.dataUrl.slice(commaIdx + 1) : m.attachment.dataUrl;
        }
        return {
          role: m.role,
          text: m.text,
          attachment:
            m.attachment && base64Data
              ? {
                  name: m.attachment.name,
                  mimeType: m.attachment.mimeType,
                  base64Data,
                }
              : undefined,
        };
      });

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          messages: apiMessages,
          currentLead: leadProfile,
        }),
      });

      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload?.error || `Request failed with status ${res.status}`);
      }

      const data = payload as ChatApiResponse;
      const assistantMsg: ChatMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        text: data.reply,
        timestamp: formatTimeNow(),
        handoffRequired: data.handoffRequired,
        handoffReason: data.handoffReason,
        compliance: evaluateWhatsAppCompliance(data.reply),
      };

      const updatedMessages = [...nextMessages, assistantMsg];
      setMessages(updatedMessages);
      if (data.leadProfile) {
        setLeadProfile(data.leadProfile);
      }

      if (data.handoffRequired) {
        setHandoffActive(true);
        setHandoffReason(data.handoffReason ?? 'Human coordinator requested');

        const newTicket: EscalationTicket = {
          id: `SIM-${String(simTickets.length + 1).padStart(3, '0')}`,
          createdAt: formatTimeNow(),
          clientSummary: text || attachment?.name || 'Simulator escalation',
          reason: data.handoffReason || 'Escalation protocol triggered',
          language: data.leadProfile?.language || 'English',
          status: 'Pending',
          transcript: updatedMessages.map((m) => ({
            role: m.role,
            text: m.text || (m.attachment ? `[File: ${m.attachment.name}]` : ''),
            timestamp: m.timestamp,
          })),
        };
        setSimTickets((prev) => [newTicket, ...prev]);
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to reach coordinator service.';
      setErrorMessage(message);
    } finally {
      setIsSending(false);
    }
  };

  const whatsappConversations = liveConversations.filter((c) => c.channel !== 'website');
  const websiteConversations = liveConversations.filter((c) => c.channel === 'website');
  const allTickets = [...serverTickets, ...simTickets];
  const pendingCount = allTickets.filter((t) => t.status === 'Pending').length;

  const isInMobileChatThread =
    mobileThreadOpen && (activeTab === 'inbox' || activeTab === 'webchat');
  const isMoreTabActive = activeTab === 'simulator' || activeTab === 'setup';

  const selectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setMoreSheetOpen(false);
    if (tab !== 'inbox' && tab !== 'webchat') {
      setMobileThreadOpen(false);
    }
  };

  return (
    <div className={isStudioFullscreen ? "fixed inset-0 z-50 bg-[#F8FAFC] flex flex-col overflow-y-auto" : "min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]"}>
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4 md:gap-8">
          <a
            href="#inbox"
            onClick={(e) => {
              e.preventDefault();
              selectTab('inbox');
            }}
            className="text-base font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Coordinator Studio
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActiveTab('inbox')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 tabular-nums ${
                activeTab === 'inbox'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {whatsappConversations.length > 0
                ? `Live Inbox (${whatsappConversations.length})`
                : 'Live Inbox'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('webchat')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 tabular-nums ${
                activeTab === 'webchat'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {websiteConversations.length > 0
                ? `Website Chats (${websiteConversations.length})`
                : 'Website Chats'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('simulator')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'simulator'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Simulator
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('knowledge')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'knowledge'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Knowledge Base
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('escalations')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 tabular-nums ${
                activeTab === 'escalations'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {pendingCount > 0 ? `Escalations (${pendingCount})` : 'Escalations'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'setup'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              WhatsApp Setup
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('tutoring')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'tutoring'
                  ? 'text-slate-900 border-[#075E54]'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Tutor Chat Rooms
            </button>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {!pwaInstall.isInstalled && (pwaInstall.isInstallable || pwaInstall.isIOS) && (
              <button
                type="button"
                onClick={() => {
                  if (pwaInstall.isInstallable) {
                    void pwaInstall.install();
                  } else {
                    setIosInstallOpen(true);
                  }
                }}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#075E54] bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Install App</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleSound}
              title={soundEnabled ? 'Mute incoming message sound' : 'Unmute incoming message sound'}
              aria-label={soundEnabled ? 'Mute incoming message sound' : 'Unmute incoming message sound'}
              className={`min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 px-2.5 py-2 text-xs font-medium rounded-xl md:rounded-lg border transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                soundEnabled
                  ? 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  : 'bg-slate-100 text-slate-400 border-slate-200 hover:text-slate-600'
              }`}
            >
              {soundEnabled ? (
                <Bell className="w-4 h-4 md:w-3.5 md:h-3.5 text-[#075E54]" />
              ) : (
                <BellOff className="w-4 h-4 md:w-3.5 md:h-3.5" />
              )}
              <span className="hidden sm:inline">{soundEnabled ? 'Sound On' : 'Muted'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsStudioFullscreen(!isStudioFullscreen)}
              title={isStudioFullscreen ? "Exit Fullscreen" : "Expand Studio to Fullscreen"}
              aria-label={isStudioFullscreen ? "Exit Fullscreen" : "Expand Studio to Fullscreen"}
              className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 px-2.5 py-2 text-xs font-medium rounded-xl md:rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {isStudioFullscreen ? (
                <Minimize2 className="w-4 h-4 md:w-3.5 md:h-3.5 text-[#075E54]" />
              ) : (
                <Maximize2 className="w-4 h-4 md:w-3.5 md:h-3.5 text-[#075E54]" />
              )}
              <span className="hidden sm:inline">{isStudioFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
            </button>
            <button
              type="button"
              onClick={handleResetChat}
              className="hidden md:inline-flex px-4 py-2 text-xs font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              New Thread
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main
        className={`flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 ${
          isInMobileChatThread
            ? 'pt-0 pb-0 lg:py-6'
            : 'pt-4 pb-24 md:py-6'
        }`}
      >
        <div
          className={`mb-4 md:mb-5 flex-col sm:flex-row sm:items-baseline justify-between gap-2 ${
            isInMobileChatThread ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <p className="text-xs text-slate-500 truncate">
            {config.businessName} · Agent: {config.agentName} ·{' '}
            {waStatus?.lastVerification?.connected
              ? `WhatsApp Connected (${waStatus.lastVerification.displayPhoneNumber || 'Verified'})`
              : waStatus?.configured
              ? 'WhatsApp Ready'
              : 'WhatsApp Setup Pending'}
          </p>
        </div>

        {activeTab === 'inbox' && (
          <LiveInboxView
            conversations={whatsappConversations}
            allConversations={liveConversations}
            focusedPhone={focusedPhone}
            onSendManualReply={handleSendManualReply}
            onToggleAiPause={handleToggleAiPause}
            onSaveChatInstructions={handleSaveChatInstructions}
            onTriggerAiFollowUp={handleTriggerAiFollowUp}
            onSaveClientContact={handleSaveClientContact}
            onOpenConversation={(phone, channel) => {
              setFocusedPhone(phone);
              setActiveTab(channel === 'website' ? 'webchat' : 'inbox');
            }}
            onTriggerTestIncoming={handleTriggerTestIncoming}
            onNavigateSetup={() => selectTab('setup')}
            onMobileThreadOpenChange={setMobileThreadOpen}
          />
        )}

        {activeTab === 'webchat' && (
          <WebsiteChatsView
            conversations={websiteConversations}
            allConversations={liveConversations}
            focusedSessionId={focusedPhone}
            allowedOrigins={waStatus?.allowedWidgetOrigins}
            businessName={config.businessName}
            agentName={config.agentName}
            onSendManualReply={handleSendManualReply}
            onToggleAiPause={handleToggleAiPause}
            onSaveChatInstructions={handleSaveChatInstructions}
            onTriggerAiFollowUp={handleTriggerAiFollowUp}
            onSaveClientContact={handleSaveClientContact}
            onOpenConversation={(phone, channel) => {
              setFocusedPhone(phone);
              setActiveTab(channel === 'website' ? 'webchat' : 'inbox');
            }}
            onTriggerTestWebsiteMessage={handleTriggerTestWebsiteMessage}
            onNavigateSetup={() => selectTab('setup')}
            onMobileThreadOpenChange={setMobileThreadOpen}
          />
        )}

        {activeTab === 'simulator' && (
          <SimulatorView
            config={config}
            messages={messages}
            leadProfile={leadProfile}
            handoffActive={handoffActive}
            handoffReason={handoffReason}
            isSending={isSending}
            errorMessage={errorMessage}
            onSendMessage={handleSendMessage}
            onResetChat={handleResetChat}
            onNavigateEscalations={() => selectTab('escalations')}
          />
        )}

        {activeTab === 'knowledge' && (
          <KnowledgeBaseView
            config={config}
            onUpdateConfig={handleUpdateConfig}
          />
        )}

        {activeTab === 'escalations' && (
          <EscalationsView
            tickets={allTickets}
            onToggleTicketStatus={handleToggleTicketStatus}
            onReturnToSimulator={() => selectTab('simulator')}
          />
        )}

        {activeTab === 'setup' && (
          <WhatsAppSetupView
            config={config}
            status={waStatus}
            onRefreshStatus={refreshStatus}
            onSavePhoneNumberId={handleSavePhoneNumberId}
            onVerifyConnection={handleVerifyConnection}
            onSaveAdminNotification={handleSaveAdminNotification}
            onTestAdminNotification={handleTestAdminNotification}
            onTriggerTestIncoming={handleTriggerTestIncoming}
            onNavigateInbox={() => selectTab('inbox')}
            onNavigateWebchat={() => selectTab('webchat')}
            pwaInstall={pwaInstall}
            browserPush={browserPush}
            onOpenIOSInstall={() => setIosInstallOpen(true)}
          />
        )}

        {activeTab === 'tutoring' && (
          <TutorChatSimulator />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Natural Thumb Zone — hidden while reading an active mobile chat thread) */}
      {!isInMobileChatThread && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
        >
          <div className="grid grid-cols-5 items-center h-[60px]">
            <button
              type="button"
              onClick={() => selectTab('inbox')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors relative ${
                activeTab === 'inbox' ? 'text-[#075E54]' : 'text-slate-500'
              }`}
            >
              <div className="relative">
                <MessageSquare className="w-5 h-5" strokeWidth={activeTab === 'inbox' ? 2.25 : 1.75} />
                {whatsappConversations.length > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#075E54] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {whatsappConversations.length > 99 ? '99+' : whatsappConversations.length}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-medium tracking-tight">WhatsApp</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('webchat')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors relative ${
                activeTab === 'webchat' ? 'text-[#075E54]' : 'text-slate-500'
              }`}
            >
              <div className="relative">
                <Globe className="w-5 h-5" strokeWidth={activeTab === 'webchat' ? 2.25 : 1.75} />
                {websiteConversations.length > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#075E54] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {websiteConversations.length > 99 ? '99+' : websiteConversations.length}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-medium tracking-tight">Website</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('escalations')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors relative ${
                activeTab === 'escalations' ? 'text-[#075E54]' : 'text-slate-500'
              }`}
            >
              <div className="relative">
                <AlertTriangle className="w-5 h-5" strokeWidth={activeTab === 'escalations' ? 2.25 : 1.75} />
                {pendingCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {pendingCount > 99 ? '99+' : pendingCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-medium tracking-tight">Alerts</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('knowledge')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'knowledge' ? 'text-[#075E54]' : 'text-slate-500'
              }`}
            >
              <BookOpen className="w-5 h-5" strokeWidth={activeTab === 'knowledge' ? 2.25 : 1.75} />
              <span className="text-[10px] font-medium tracking-tight">Knowledge</span>
            </button>

            <button
              type="button"
              onClick={() => setMoreSheetOpen(true)}
              aria-expanded={moreSheetOpen}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                moreSheetOpen || isMoreTabActive ? 'text-[#075E54]' : 'text-slate-500'
              }`}
            >
              <Menu className="w-5 h-5" strokeWidth={moreSheetOpen || isMoreTabActive ? 2.25 : 1.75} />
              <span className="text-[10px] font-medium tracking-tight">More</span>
            </button>
          </div>
        </nav>
      )}

      {/* Mobile "More" Bottom Sheet */}
      {moreSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More tools"
          onClick={() => setMoreSheetOpen(false)}
          className="md:hidden fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]"
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between px-1 mb-3">
              <h2 className="text-sm font-display font-semibold text-slate-900">
                Studio Tools
              </h2>
              <button
                type="button"
                onClick={() => setMoreSheetOpen(false)}
                aria-label="Close menu"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => selectTab('setup')}
                className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3.5 text-left transition-colors ${
                  activeTab === 'setup'
                    ? 'bg-emerald-50 text-[#075E54]'
                    : 'hover:bg-slate-50 active:bg-slate-100 text-slate-800'
                }`}
              >
                <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                  <Settings className="w-4 h-4 text-[#075E54]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">WhatsApp &amp; Widget Setup</p>
                  <p className="text-xs text-slate-500 truncate">
                    Meta API status, alert number &amp; website embed snippet
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => selectTab('simulator')}
                className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3.5 text-left transition-colors ${
                  activeTab === 'simulator'
                    ? 'bg-emerald-50 text-[#075E54]'
                    : 'hover:bg-slate-50 active:bg-slate-100 text-slate-800'
                }`}
              >
                <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                  <FlaskConical className="w-4 h-4 text-[#075E54]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">AI Simulator</p>
                  <p className="text-xs text-slate-500 truncate">
                    Test Sara replies, syllabus photos &amp; escalation triggers
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreSheetOpen(false);
                  handleResetChat();
                }}
                className="w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3.5 text-left hover:bg-slate-50 active:bg-slate-100 text-slate-800 transition-colors"
              >
                <div className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0">
                  <Plus className="w-4 h-4 text-[#075E54]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">New Simulator Thread</p>
                  <p className="text-xs text-slate-500 truncate">
                    Start a fresh test conversation with {config.agentName}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleToggleSound}
                className="w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3.5 text-left hover:bg-slate-50 active:bg-slate-100 text-slate-800 transition-colors"
              >
                <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                  {soundEnabled ? (
                    <Bell className="w-4 h-4 text-[#075E54]" />
                  ) : (
                    <BellOff className="w-4 h-4 text-slate-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">
                    Incoming Sound Alerts: {soundEnabled ? 'On' : 'Muted'}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    Tap to {soundEnabled ? 'mute' : 'enable'} live message chimes
                  </p>
                </div>
              </button>

              {!pwaInstall.isInstalled && (pwaInstall.isInstallable || pwaInstall.isIOS) && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreSheetOpen(false);
                    if (pwaInstall.isInstallable) {
                      void pwaInstall.install();
                    } else {
                      setIosInstallOpen(true);
                    }
                  }}
                  className="w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3.5 text-left hover:bg-emerald-50/70 active:bg-emerald-100 text-slate-800 transition-colors"
                >
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4 text-[#075E54]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">Add Studio to Home Screen</p>
                    <p className="text-xs text-slate-500 truncate">
                      Install app for instant home-screen popup notifications
                    </p>
                  </div>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* iOS Safari Add to Home Screen Instructions Modal */}
      {iosInstallOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add to Home Screen on iPhone or iPad"
          onClick={() => setIosInstallOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-semibold text-slate-900">
                  Add Studio to iPhone Home Screen
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Apple requires adding web apps to your Home Screen before popup notifications appear on your lock screen.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIosInstallOpen(false)}
                aria-label="Close instructions"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="space-y-3 text-xs text-slate-700">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-50 text-[#075E54] font-semibold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  <span>Tap the Safari</span>
                  <Share className="w-4 h-4 text-[#075E54] inline" />
                  <strong>Share</strong>
                  <span>button at the bottom of your screen.</span>
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-50 text-[#075E54] font-semibold flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  <span>Scroll down and tap</span>
                  <PlusSquare className="w-4 h-4 text-[#075E54] inline" />
                  <strong>Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-50 text-[#075E54] font-semibold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  Open <strong>Coordinator Studio</strong> from your Home Screen icon, then tap{' '}
                  <strong>Enable Popup Notifications</strong> in Setup.
                </span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setIosInstallOpen(false)}
              className="w-full min-h-[44px] py-2 text-xs font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-xl transition-colors"
            >
              Got It
            </button>
          </div>
        </div>
      )}

      {/* Real-time incoming WhatsApp & Website text pop-up alerts */}
      {incomingAlerts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-[76px] md:bottom-5 left-3 right-3 sm:left-auto sm:right-5 z-50 flex flex-col gap-2.5 sm:w-[340px]"
        >
          {incomingAlerts.map((alert) => (
            <div
              key={alert.id}
              className="bg-white border border-slate-200 rounded-2xl shadow-lg p-3.5 transition-all"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenAlertThread(alert)}
                  className="flex items-start gap-2.5 text-left min-w-0 flex-1 group"
                >
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-[#075E54] flex items-center justify-center shrink-0 mt-0.5">
                    {alert.channel === 'website' ? (
                      <Globe className="w-4 h-4" />
                    ) : (
                      <MessageSquare className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900 truncate group-hover:text-[#075E54]">
                        {alert.contactName}
                      </p>
                      <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                        {alert.timestamp}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      <span className="font-medium text-[#075E54]">
                        {alert.channel === 'website' ? 'Website' : 'WhatsApp'}
                      </span>
                      {' · '}
                      <span className={alert.channel === 'whatsapp' ? 'font-mono' : ''}>
                        {alert.subtitle}
                      </span>
                    </p>
                    <p className="text-xs text-slate-700 mt-1 line-clamp-2 leading-snug">
                      {alert.text}
                    </p>
                    <span className="inline-block text-[11px] font-medium text-[#075E54] mt-1.5 group-hover:underline">
                      {alert.channel === 'website' ? 'Open website chat' : 'Open conversation'}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => dismissIncomingAlert(alert.id)}
                  aria-label="Dismiss notification"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
