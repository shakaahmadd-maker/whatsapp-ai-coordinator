import React, { useState, useEffect, useRef } from 'react';
import {
  Send,
  PauseCircle,
  PlayCircle,
  Globe,
  FlaskConical,
  AlertTriangle,
  X,
  Check,
  Copy,
  FileText,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Film,
  Volume2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  ArrowLeft,
  Search,
  Save,
  Mail,
  Phone,
  Code2,
  Pencil,
  History,
  Paperclip,
  Mic,
  Square,
  Trash2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type {
  LiveConversation,
  LiveConversationMessage,
  ReplyMediaAttachment,
} from '../types/agent';
import {
  formatBytesLabel,
  formatRecordingDuration,
  MAX_OUTBOUND_MEDIA_BYTES,
  OUTBOUND_MEDIA_ACCEPT,
  pickSupportedRecorderMime,
  prepareFileAttachment,
  readBlobAsBase64,
  type PendingOutboundMedia,
} from '../utils/mediaComposer';
import { WhatsAppText } from './WhatsAppText';

export interface TestWebsiteMessagePayload {
  visitorName: string;
  visitorEmail?: string;
  visitorPhone?: string;
  pageUrl?: string;
  text: string;
}

interface WebsiteChatsViewProps {
  conversations: LiveConversation[];
  allConversations?: LiveConversation[];
  focusedSessionId?: string | null;
  allowedOrigins?: string[];
  businessName: string;
  agentName: string;
  onSendManualReply: (
    sessionId: string,
    text: string,
    attachment?: ReplyMediaAttachment
  ) => Promise<void>;
  onToggleAiPause: (sessionId: string, aiPaused: boolean) => Promise<void>;
  onSaveChatInstructions: (sessionId: string, instructions: string) => Promise<void>;
  onTriggerAiFollowUp: (sessionId: string, instructions: string) => Promise<void>;
  onSaveClientContact?: (sessionId: string, email: string) => Promise<void>;
  onOpenConversation?: (phone: string, channel: 'whatsapp' | 'website') => void;
  onTriggerTestWebsiteMessage: (payload: TestWebsiteMessagePayload) => Promise<string | null>;
  onNavigateSetup: () => void;
  onMobileThreadOpenChange?: (isOpen: boolean) => void;
}

function normalizeEmailValue(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed) ? trimmed : null;
}

function formatHistoryDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function sanitizeAttrValue(value: string): string {
  return value.replace(/["<>]/g, '').trim();
}

function buildEmbedSnippet(origin: string, businessName: string, agentName: string): string {
  const safeOrigin = sanitizeAttrValue(origin);
  const safeBrand = sanitizeAttrValue(businessName || 'University Tutors');
  const safeAgent = sanitizeAttrValue(agentName || 'Sara');
  return `<script src="${safeOrigin}/widget.js" data-studio-url="${safeOrigin}" data-brand="${safeBrand}" data-agent="${safeAgent}" async defer></script>`;
}

function getSafeExternalUrl(raw?: string): { href: string; label: string } | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const path = `${parsed.pathname}${parsed.search}`.replace(/\/$/, '') || '/';
    return {
      href: parsed.toString(),
      label: `${parsed.hostname}${path === '/' ? '' : path}`,
    };
  } catch {
    return null;
  }
}

function isSafeMediaUrl(url?: string): url is string {
  return typeof url === 'string' && url.startsWith('/api/whatsapp/media/');
}

function getMediaPreviewLabel(msg: LiveConversationMessage): string {
  if (msg.mediaKind === 'image') return 'Photo';
  if (msg.mediaKind === 'sticker') return 'Sticker';
  if (msg.mediaKind === 'video') return 'Video';
  if (msg.mediaKind === 'audio') return 'Voice note';
  if (msg.mediaKind === 'document') return msg.attachmentName || 'Document';
  if (msg.attachmentName) return `File: ${msg.attachmentName}`;
  return 'Attachment';
}

function getEffectiveMediaKind(
  msg: LiveConversationMessage
): 'image' | 'video' | 'audio' | 'document' | 'sticker' | null {
  if (msg.mediaKind) return msg.mediaKind;
  const mime = msg.mediaMimeType?.toLowerCase() || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (msg.mediaUrl) return 'document';
  return null;
}

export const WebsiteChatsView: React.FC<WebsiteChatsViewProps> = ({
  conversations,
  allConversations,
  focusedSessionId,
  allowedOrigins,
  businessName,
  agentName,
  onSendManualReply,
  onToggleAiPause,
  onSaveChatInstructions,
  onTriggerAiFollowUp,
  onSaveClientContact,
  onOpenConversation,
  onTriggerTestWebsiteMessage,
  onNavigateSetup,
  onMobileThreadOpenChange,
}) => {
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    focusedSessionId ?? conversations[0]?.phone ?? null
  );
  const [mobilePane, setMobilePane] = useState<'list' | 'thread'>(
    focusedSessionId ? 'thread' : 'list'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const [embedOpen, setEmbedOpen] = useState(conversations.length === 0);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const [showTestPanel, setShowTestPanel] = useState(false);
  const [testingSample, setTestingSample] = useState(false);
  const [testVisitorName, setTestVisitorName] = useState('Hamza Ali');
  const [testVisitorEmail, setTestVisitorEmail] = useState('hamza.ali@example.com');
  const [testPageUrl, setTestPageUrl] = useState('https://university-tutors.com/request-tutor');
  const [testMessage, setTestMessage] = useState(
    'Hi, I found your site and need help preparing for my Undergraduate Calculus final next week. How does booking work?'
  );
  const [testError, setTestError] = useState<string | null>(null);

  const [lightboxMedia, setLightboxMedia] = useState<{
    url: string;
    name?: string;
  } | null>(null);
  const [brokenMediaIds, setBrokenMediaIds] = useState<Record<string, boolean>>({});

  const [instructionsOpen, setInstructionsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [instructionsDraft, setInstructionsDraft] = useState('');
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [instructionsFeedback, setInstructionsFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [editingEmail, setEditingEmail] = useState(false);
  const [emailDraft, setEmailDraft] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [pendingMedia, setPendingMedia] = useState<PendingOutboundMedia | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<BlobPart[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const discardRecordingOnStopRef = useRef(false);

  const stopRecordingTracksAndTimer = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const clearPendingMedia = () => {
    setPendingMedia((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  };

  useEffect(() => {
    return () => {
      stopRecordingTracksAndTimer();
      setPendingMedia((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return null;
      });
    };
  }, []);

  const studioOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-studio-domain.com';
  const embedSnippet = buildEmbedSnippet(studioOrigin, businessName, agentName);

  const combinedPool = allConversations && allConversations.length > 0 ? allConversations : conversations;
  const emailVisitCounts = new Map<string, number>();
  for (const c of combinedPool) {
    const norm = normalizeEmailValue(c.visitorEmail);
    if (norm) {
      emailVisitCounts.set(norm, (emailVisitCounts.get(norm) || 0) + 1);
    }
  }

  const filteredConversations = conversations.filter((conv) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const lastText = conv.messages[conv.messages.length - 1]?.text?.toLowerCase() || '';
    return (
      conv.contactName.toLowerCase().includes(q) ||
      (conv.visitorEmail || '').toLowerCase().includes(q) ||
      (conv.visitorPhone || '').toLowerCase().includes(q) ||
      lastText.includes(q)
    );
  });

  const activeConv =
    conversations.find((c) => c.phone === selectedSessionId) ?? conversations[0] ?? null;

  useEffect(() => {
    if (focusedSessionId && conversations.some((c) => c.phone === focusedSessionId)) {
      setSelectedSessionId(focusedSessionId);
      setMobilePane('thread');
    }
  }, [focusedSessionId, conversations]);

  useEffect(() => {
    if (!selectedSessionId && conversations.length > 0) {
      setSelectedSessionId(conversations[0].phone);
    }
  }, [conversations, selectedSessionId]);

  useEffect(() => {
    const isThreadVisible = mobilePane === 'thread' && Boolean(activeConv);
    onMobileThreadOpenChange?.(isThreadVisible);
    return () => {
      onMobileThreadOpenChange?.(false);
    };
  }, [mobilePane, activeConv, onMobileThreadOpenChange]);

  useEffect(() => {
    setInstructionsDraft(activeConv?.customInstructions || '');
    setInstructionsFeedback(null);
    setEditingEmail(false);
    setEmailDraft(activeConv?.visitorEmail || '');
    setEmailError(null);
    setHistoryOpen(false);
  }, [activeConv?.phone, activeConv?.customInstructions, activeConv?.visitorEmail]);

  useEffect(() => {
    setComposerError(null);
    clearPendingMedia();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      discardRecordingOnStopRef.current = true;
      mediaRecorderRef.current.stop();
    }
    stopRecordingTracksAndTimer();
    setIsRecording(false);
    setRecordingSeconds(0);
  }, [activeConv?.phone]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages.length, mobilePane]);

  useEffect(() => {
    if (!lightboxMedia) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxMedia(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxMedia]);

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(embedSnippet);
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setComposerError(null);
    try {
      const prepared = await prepareFileAttachment(file);
      setPendingMedia((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return prepared;
      });
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Unable to attach file.');
    }
  };

  const handleStartRecording = async () => {
    if (isRecording || sendingReply) return;
    setComposerError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setComposerError(
        'Voice recording is not supported in this browser. Attach an audio file instead.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordingChunksRef.current = [];
      discardRecordingOnStopRef.current = false;

      const mimeOption = pickSupportedRecorderMime();
      const recorder = mimeOption
        ? new MediaRecorder(stream, { mimeType: mimeOption })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordingChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopRecordingTracksAndTimer();
        setIsRecording(false);
        const shouldDiscard = discardRecordingOnStopRef.current;
        discardRecordingOnStopRef.current = false;
        if (shouldDiscard) {
          recordingChunksRef.current = [];
          return;
        }

        const rawType = recorder.mimeType || mimeOption || 'audio/webm';
        const baseMime = rawType.split(';')[0].trim().toLowerCase() || 'audio/webm';
        const blob = new Blob(recordingChunksRef.current, { type: baseMime });
        recordingChunksRef.current = [];

        if (blob.size === 0) {
          setComposerError('Recorded voice note was empty.');
          return;
        }
        if (blob.size > MAX_OUTBOUND_MEDIA_BYTES) {
          setComposerError('Voice recording exceeds the 12 MB limit.');
          return;
        }

        const ext = baseMime.includes('ogg')
          ? 'ogg'
          : baseMime.includes('mp4')
          ? 'm4a'
          : 'webm';
        void readBlobAsBase64(blob)
          .then((base64Data) => {
            const previewUrl = URL.createObjectURL(blob);
            setPendingMedia((prev) => {
              if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
              return {
                name: `voice-note-${Date.now()}.${ext}`,
                mimeType: baseMime,
                base64Data,
                kind: 'audio',
                sizeLabel: formatBytesLabel(blob.size),
                previewUrl,
                isVoiceNote: true,
              };
            });
          })
          .catch((err) => {
            setComposerError(err instanceof Error ? err.message : 'Failed to process voice recording.');
          });
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      stopRecordingTracksAndTimer();
      setIsRecording(false);
      setComposerError('Microphone permission was denied.');
    }
  };

  const handleStopRecording = (discard = false) => {
    discardRecordingOnStopRef.current = discard;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopRecordingTracksAndTimer();
      setIsRecording(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || sendingReply) return;
    const trimmed = replyDraft.trim();
    if (!trimmed && !pendingMedia) return;
    setSendingReply(true);
    setComposerError(null);
    try {
      const attachmentPayload: ReplyMediaAttachment | undefined = pendingMedia
        ? {
            name: pendingMedia.name,
            mimeType: pendingMedia.mimeType,
            base64Data: pendingMedia.base64Data,
            isVoiceNote: pendingMedia.isVoiceNote,
          }
        : undefined;
      await onSendManualReply(activeConv.phone, trimmed, attachmentPayload);
      setReplyDraft('');
      clearPendingMedia();
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Failed to send reply.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleSaveInstructions = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConv || savingInstructions) return;
    setSavingInstructions(true);
    setInstructionsFeedback(null);
    try {
      await onSaveChatInstructions(activeConv.phone, instructionsDraft);
      setInstructionsFeedback({
        type: 'success',
        text: instructionsDraft.trim()
          ? 'Saved — Gemini will follow these instructions for this website visitor.'
          : 'Cleared custom instructions for this chat.',
      });
    } catch (err) {
      setInstructionsFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save instructions.',
      });
    } finally {
      setSavingInstructions(false);
    }
  };

  const handleClearInstructions = async () => {
    if (!activeConv || savingInstructions) return;
    setSavingInstructions(true);
    setInstructionsFeedback(null);
    try {
      setInstructionsDraft('');
      await onSaveChatInstructions(activeConv.phone, '');
      setInstructionsFeedback({
        type: 'success',
        text: 'Cleared custom instructions for this chat.',
      });
    } catch (err) {
      setInstructionsFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to clear instructions.',
      });
    } finally {
      setSavingInstructions(false);
    }
  };

  const handleSendAiFollowUp = async () => {
    if (!activeConv || sendingFollowUp || !instructionsDraft.trim()) return;
    setSendingFollowUp(true);
    setInstructionsFeedback(null);
    try {
      await onTriggerAiFollowUp(activeConv.phone, instructionsDraft);
      setInstructionsFeedback({
        type: 'success',
        text: 'AI follow-up generated and delivered to the visitor chat widget.',
      });
    } catch (err) {
      setInstructionsFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to send AI follow-up.',
      });
    } finally {
      setSendingFollowUp(false);
    }
  };

  const handleSimulateSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!testMessage.trim() || testingSample) return;
    setTestingSample(true);
    setTestError(null);
    try {
      const createdId = await onTriggerTestWebsiteMessage({
        visitorName: testVisitorName.trim() || 'Website Visitor',
        visitorEmail: testVisitorEmail.trim() || undefined,
        pageUrl: testPageUrl.trim() || 'https://university-tutors.com',
        text: testMessage.trim(),
      });
      if (createdId) {
        setSelectedSessionId(createdId);
        setMobilePane('thread');
      }
      setShowTestPanel(false);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Failed to simulate website chat.');
    } finally {
      setTestingSample(false);
    }
  };

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    setExportError(null);
    try {
      const res = await fetch('/api/clients/export.csv?channel=website');
      if (!res.ok) {
        throw new Error('Could not export website client leads.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'university-tutors-website-clients.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSaveEmail = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConv || !onSaveClientContact || savingEmail) return;
    const trimmed = emailDraft.trim();
    if (trimmed && !normalizeEmailValue(trimmed)) {
      setEmailError('Enter a valid email address.');
      return;
    }
    setSavingEmail(true);
    setEmailError(null);
    try {
      await onSaveClientContact(activeConv.phone, trimmed);
      setEditingEmail(false);
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : 'Could not save email.');
    } finally {
      setSavingEmail(false);
    }
  };

  const activeSafePage = getSafeExternalUrl(activeConv?.pageUrl);
  const activeNormalizedEmail = normalizeEmailValue(activeConv?.visitorEmail);
  const priorChats = activeNormalizedEmail
    ? combinedPool
        .filter(
          (c) =>
            c.phone !== activeConv?.phone &&
            normalizeEmailValue(c.visitorEmail) === activeNormalizedEmail
        )
        .sort((a, b) => (b.lastActiveAt || '').localeCompare(a.lastActiveAt || ''))
    : [];

  const [isFullscreen, setIsFullscreen] = useState(false);

  return (
    <div className={isFullscreen ? "fixed inset-0 z-50 bg-[#F8FAFC] p-3 md:p-6 flex flex-col h-full w-full overflow-hidden" : ""}>
      <div className="space-y-4 flex-1 flex flex-col min-h-0 h-full">
        {/* Collapsible Embed Widget Strip (hidden on mobile while viewing an active thread) */}
        <div
          className={`bg-white border border-slate-200 rounded-2xl lg:rounded-xl px-4 sm:px-5 py-3.5 ${
            mobilePane === 'thread' && activeConv ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setEmbedOpen((v) => !v)}
              className="flex-1 min-h-[40px] flex items-center justify-between gap-3 text-left"
            >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <Code2 className="w-4 h-4 text-[#075E54]" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">
                  Embed Widget on university-tutors.com
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  1-line script tag · live sync with Sara AI &amp; WhatsApp alerts
                </p>
              </div>
            </div>
            <span className="text-xs font-medium text-[#075E54] flex items-center gap-1 shrink-0">
              <span className="hidden sm:inline">{embedOpen ? 'Hide Snippet' : 'Show Embed Code'}</span>
              <span className="sm:hidden">{embedOpen ? 'Hide' : 'Code'}</span>
              {embedOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition shrink-0"
            title={isFullscreen ? "Exit Fullscreen" : "Expand to Fullscreen"}
            aria-label={isFullscreen ? "Exit Fullscreen" : "Expand to Fullscreen"}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4 text-[#075E54]" /> : <Maximize2 className="w-4 h-4 text-[#075E54]" />}
          </button>
          </div>

          {embedOpen && (
            <div className="mt-3.5 pt-3.5 border-t border-slate-100 space-y-2.5">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <code className="flex-1 px-3 py-2 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 overflow-x-auto whitespace-nowrap">
                  {embedSnippet}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopySnippet()}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-lg transition-colors flex items-center justify-center gap-1.5 shrink-0"
                >
                  {copiedSnippet ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied Snippet</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Embed Code</span>
                    </>
                  )}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  Allowed widget origins:{' '}
                  <span className="font-mono text-slate-700">
                    {(allowedOrigins && allowedOrigins.length > 0
                      ? allowedOrigins
                      : ['https://university-tutors.com', 'https://www.university-tutors.com']
                    ).join(', ')}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={onNavigateSetup}
                  className="font-medium text-[#075E54] hover:underline"
                >
                  Configure WhatsApp alerts in Setup
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Main Workspace: Empty State OR 2-Column Live Website Chats */}
        {conversations.length === 0 ? (
          <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl p-8">
            <div className="text-center">
              <Globe className="w-8 h-8 text-[#075E54] mx-auto mb-3" />
              <h2 className="text-base font-display font-semibold text-slate-900">
                No Website Chats Yet
              </h2>
              <p className="text-sm text-slate-600 mt-2 max-w-lg mx-auto">
                Once the embed script above is added to{' '}
                <span className="font-medium text-slate-800">university-tutors.com</span>, student
                messages and file uploads from the website widget will appear in this dedicated tab.
              </p>
            </div>

            <form
              onSubmit={handleSimulateSubmit}
              className="mt-6 space-y-3 text-left border-t border-slate-200 pt-5"
            >
              <p className="text-xs font-semibold text-slate-800">
                Simulate a Website Visitor Message
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Visitor Name
                  </label>
                  <input
                    type="text"
                    value={testVisitorName}
                    onChange={(e) => setTestVisitorName(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Visitor Email (optional)
                  </label>
                  <input
                    type="email"
                    value={testVisitorEmail}
                    onChange={(e) => setTestVisitorEmail(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Page URL on university-tutors.com
                </label>
                <input
                  type="url"
                  value={testPageUrl}
                  onChange={(e) => setTestPageUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Visitor Message
                </label>
                <textarea
                  rows={2}
                  value={testMessage}
                  onChange={(e) => setTestMessage(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              {testError && <p className="text-xs text-red-700 font-medium">{testError}</p>}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  disabled={testingSample || !testMessage.trim()}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-lg transition-colors disabled:opacity-50"
                >
                  {testingSample ? 'Sending to Sara...' : 'Simulate Website Visitor Chat'}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className={`grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch ${isFullscreen ? "flex-1 min-h-0 h-full" : ""}`}>
            {/* Left Column: Website Visitors */}
            <div
              className={`lg:col-span-4 bg-white border border-slate-200 rounded-2xl lg:rounded-xl overflow-hidden flex flex-col ${isFullscreen ? "h-full flex-1 min-h-0" : ""} ${
                mobilePane === 'thread' ? 'hidden lg:block' : 'block'
              }`}
            >
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-sm font-display font-semibold text-slate-900 truncate">
                    Website Visitors
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums shrink-0">
                    ({conversations.length})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    disabled={exportingCsv}
                    title="Download Website Clients CSV"
                    className="min-h-[38px] lg:min-h-0 px-2.5 py-1.5 lg:py-1 text-xs lg:text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg lg:rounded-md transition-colors flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{exportingCsv ? 'Exporting...' : 'Export CSV'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTestPanel((v) => !v)}
                    className="min-h-[38px] lg:min-h-0 px-3 py-1.5 lg:px-2.5 lg:py-1 text-xs lg:text-[11px] font-medium text-[#075E54] bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg lg:rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {showTestPanel ? (
                      <>
                        <X className="w-3.5 h-3.5" />
                        <span>Close Test</span>
                      </>
                    ) : (
                      <>
                        <FlaskConical className="w-3.5 h-3.5" />
                        <span>Simulate</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              {exportError && (
                <p className="px-4 py-2 text-[11px] text-red-700 bg-red-50 border-b border-red-200">
                  {exportError}
                </p>
              )}

              {/* Search Bar */}
              <div className="px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/60">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search visitor, email, or message..."
                    className="w-full pl-9 pr-8 py-2 text-[16px] sm:text-xs bg-white border border-slate-200 rounded-xl lg:rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {showTestPanel && (
                <form
                  onSubmit={handleSimulateSubmit}
                  className="p-3.5 bg-slate-50 border-b border-slate-200 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Visitor Name
                      </label>
                      <input
                        type="text"
                        value={testVisitorName}
                        onChange={(e) => setTestVisitorName(e.target.value)}
                        className="w-full px-3 py-2 text-[16px] sm:text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Email
                      </label>
                      <input
                        type="email"
                        value={testVisitorEmail}
                        onChange={(e) => setTestVisitorEmail(e.target.value)}
                        className="w-full px-3 py-2 text-[16px] sm:text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Page URL
                    </label>
                    <input
                      type="url"
                      value={testPageUrl}
                      onChange={(e) => setTestPageUrl(e.target.value)}
                      className="w-full px-3 py-2 text-[16px] sm:text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Visitor Message
                    </label>
                    <textarea
                      rows={2}
                      value={testMessage}
                      onChange={(e) => setTestMessage(e.target.value)}
                      className="w-full px-3 py-2 text-[16px] sm:text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                    />
                  </div>
                  {testError && <p className="text-[11px] text-red-700 font-medium">{testError}</p>}
                  <button
                    type="submit"
                    disabled={testingSample || !testMessage.trim()}
                    className="w-full min-h-[44px] lg:min-h-0 py-2 px-3 text-xs font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-lg transition-colors disabled:opacity-50"
                  >
                    {testingSample ? 'Sending to Sara...' : 'Send Simulated Visitor Message'}
                  </button>
                </form>
              )}

              <div className={`divide-y divide-slate-100 ${isFullscreen ? "flex-1 min-h-0 overflow-y-auto" : "lg:max-h-[540px] lg:overflow-y-auto"}`}>
                {filteredConversations.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">
                    No website chats match &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  filteredConversations.map((conv) => {
                    const lastMsg = conv.messages[conv.messages.length - 1];
                    const isSelected = activeConv?.phone === conv.phone;
                    const previewText = lastMsg
                      ? lastMsg.text?.trim() || getMediaPreviewLabel(lastMsg)
                      : '';
                    const lastMediaKind = lastMsg ? getEffectiveMediaKind(lastMsg) : null;
                    const safePage = getSafeExternalUrl(conv.pageUrl);
                    const subtitle =
                      conv.visitorEmail ||
                      conv.visitorPhone ||
                      safePage?.label ||
                      'university-tutors.com';

                    return (
                      <button
                        key={conv.phone}
                        type="button"
                        onClick={() => {
                          setSelectedSessionId(conv.phone);
                          setMobilePane('thread');
                        }}
                        className={`w-full text-left px-4 py-3.5 lg:py-3 min-h-[72px] lg:min-h-0 transition-colors flex items-center gap-3 active:bg-slate-100 ${
                          isSelected ? 'lg:bg-emerald-50/60 hover:bg-slate-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="w-10 h-10 lg:w-9 lg:h-9 rounded-full bg-emerald-50 border border-emerald-200/80 flex items-center justify-center shrink-0">
                          <Globe className="w-4 h-4 text-[#075E54]" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm lg:text-xs font-semibold text-slate-900 truncate">
                              {conv.contactName}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                              {lastMsg?.timestamp || ''}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-[11px] text-slate-500 truncate">{subtitle}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {(() => {
                                const norm = normalizeEmailValue(conv.visitorEmail);
                                const visitCount = norm ? emailVisitCounts.get(norm) || 1 : 1;
                                return visitCount > 1 ? (
                                  <span
                                    title={`${visitCount} chats linked to ${norm}`}
                                    className="text-[10px] font-medium text-slate-500 tabular-nums"
                                  >
                                    {visitCount} chats ·
                                  </span>
                                ) : null;
                              })()}
                              {conv.customInstructions?.trim() && (
                                <span
                                  title="Custom Gemini instructions active for this chat"
                                  className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#075E54]"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  <span>Note</span>
                                </span>
                              )}
                              <span
                                className={`text-[11px] font-medium ${
                                  conv.aiPaused ? 'text-amber-700' : 'text-emerald-700'
                                }`}
                              >
                                {conv.aiPaused ? 'Human' : 'AI Auto'}
                              </span>
                            </div>
                          </div>
                          {lastMsg && (
                            <div className="flex items-center gap-1.5 mt-1 min-w-0">
                              {!lastMsg.text?.trim() && lastMediaKind && (
                                <span className="text-slate-400 shrink-0">
                                  {lastMediaKind === 'image' || lastMediaKind === 'sticker' ? (
                                    <ImageIcon className="w-3.5 h-3.5" />
                                  ) : lastMediaKind === 'video' ? (
                                    <Film className="w-3.5 h-3.5" />
                                  ) : lastMediaKind === 'audio' ? (
                                    <Volume2 className="w-3.5 h-3.5" />
                                  ) : (
                                    <FileText className="w-3.5 h-3.5" />
                                  )}
                                </span>
                              )}
                              <p className="text-xs text-slate-600 truncate">{previewText}</p>
                            </div>
                          )}
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 lg:hidden" />
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Column: Live Website Thread */}
            <div
              className={`lg:col-span-8 bg-white border-y sm:border border-slate-200 sm:rounded-xl overflow-hidden flex flex-col -mx-4 sm:mx-0 ${isFullscreen ? "h-full flex-1 min-h-0" : "h-[calc(100dvh-56px)] sm:h-[calc(100dvh-96px)] lg:h-[640px]"} ${
                mobilePane === 'thread' ? 'flex' : 'hidden lg:flex'
              }`}
            >
              {activeConv ? (
                <>
                  {/* Thread Header */}
                  <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 sm:gap-4 shrink-0 bg-white">
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => setMobilePane('list')}
                        aria-label="Back to website chats"
                        className="lg:hidden min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200 shrink-0"
                      >
                        <ArrowLeft className="w-5 h-5" />
                      </button>
                      <div className="hidden sm:flex w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200 items-center justify-center shrink-0">
                        <Globe className="w-4 h-4 text-[#075E54]" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-display font-semibold text-slate-900 truncate">
                            {activeConv.contactName}
                          </h3>
                          {!editingEmail && activeConv.visitorEmail && (
                            <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500 truncate">
                              <Mail className="w-3 h-3 shrink-0" />
                              <span className="truncate">{activeConv.visitorEmail}</span>
                            </span>
                          )}
                          {onSaveClientContact && !editingEmail && (
                            <button
                              type="button"
                              onClick={() => {
                                setEmailDraft(activeConv.visitorEmail || '');
                                setEmailError(null);
                                setEditingEmail(true);
                              }}
                              title={activeConv.visitorEmail ? 'Edit visitor email' : 'Add visitor email'}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#075E54] hover:underline shrink-0"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>{activeConv.visitorEmail ? 'Edit' : 'Add Email'}</span>
                            </button>
                          )}
                          {activeConv.visitorPhone && (
                            <span className="hidden sm:inline-flex items-center gap-1 font-mono text-xs text-slate-500">
                              <Phone className="w-3 h-3 shrink-0" />
                              <span>{activeConv.visitorPhone}</span>
                            </span>
                          )}
                        </div>
                        {editingEmail ? (
                          <form onSubmit={handleSaveEmail} className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <input
                              type="email"
                              value={emailDraft}
                              onChange={(e) => {
                                setEmailDraft(e.target.value);
                                setEmailError(null);
                              }}
                              placeholder="student@university.edu"
                              className="px-2.5 py-1 text-[16px] sm:text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-emerald-700 min-w-[180px]"
                            />
                            <button
                              type="submit"
                              disabled={savingEmail}
                              className="px-2.5 py-1 text-[11px] font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-md disabled:opacity-50"
                            >
                              {savingEmail ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEmail(false);
                                setEmailError(null);
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                            >
                              Cancel
                            </button>
                            {emailError && (
                              <span className="text-[11px] text-red-700 w-full">{emailError}</span>
                            )}
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 mt-0.5">
                            <span className="truncate">
                              {activeConv.visitorEmail ? (
                                <>
                                  <span className="sm:hidden">{activeConv.visitorEmail} · </span>
                                  {[
                                    activeConv.leadProfile?.subject || 'Subject pending',
                                    activeConv.leadProfile?.academicLevel || 'Level pending',
                                  ].join(' · ')}
                                </>
                              ) : (
                                [
                                  activeConv.leadProfile?.subject || 'Subject pending',
                                  activeConv.leadProfile?.academicLevel || 'Level pending',
                                ].join(' · ')
                              )}
                            </span>
                            {activeSafePage && (
                              <>
                                <span className="hidden sm:inline">·</span>
                                <a
                                  href={activeSafePage.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="hidden sm:inline-flex items-center gap-1 text-[#075E54] hover:underline truncate max-w-[240px]"
                                  title={activeSafePage.href}
                                >
                                  <span className="truncate">{activeSafePage.label}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onToggleAiPause(activeConv.phone, !activeConv.aiPaused)}
                      className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                        activeConv.aiPaused
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                          : 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {activeConv.aiPaused ? (
                        <>
                          <PlayCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span className="sm:hidden">Resume AI</span>
                          <span className="hidden sm:inline">Resume AI Replies</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span className="sm:hidden">Pause AI</span>
                          <span className="hidden sm:inline">Pause AI for Human Takeover</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Per-Chat Gemini Instructions Container */}
                  <div className="bg-slate-50 border-b border-slate-200 px-4 sm:px-5 py-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setInstructionsOpen((prev) => !prev)}
                      className="w-full min-h-[36px] flex items-center justify-between gap-3 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 text-[#075E54] shrink-0" />
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          Gemini Instructions
                          <span className="hidden sm:inline"> for {activeConv.contactName}</span>
                        </span>
                        {activeConv.customInstructions?.trim() ? (
                          <span className="text-[11px] font-medium text-emerald-700 truncate">
                            · Active{!instructionsOpen ? `: ${activeConv.customInstructions}` : ''}
                          </span>
                        ) : (
                          <span className="hidden sm:inline text-[11px] text-slate-500 truncate">
                            · Optional visitor-specific follow-up or guidance
                          </span>
                        )}
                      </div>
                      <span className="text-slate-500 shrink-0">
                        {instructionsOpen ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                    </button>

                    {instructionsOpen && (
                      <form onSubmit={handleSaveInstructions} className="mt-2.5 space-y-2">
                        <textarea
                          rows={2}
                          value={instructionsDraft}
                          onChange={(e) => {
                            setInstructionsDraft(e.target.value);
                            setInstructionsFeedback(null);
                          }}
                          placeholder={`Give Gemini instructions specific to ${activeConv.contactName} (e.g., "Ask for their WhatsApp number to share tutor profiles", "Follow up on the syllabus PDF they uploaded")...`}
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700 resize-y"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="submit"
                              disabled={
                                savingInstructions ||
                                instructionsDraft.trim() ===
                                  (activeConv.customInstructions || '').trim()
                              }
                              className="px-3 py-1.5 text-[11px] font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-md transition-colors flex items-center gap-1.5 disabled:opacity-45"
                            >
                              <Save className="w-3 h-3" />
                              <span>{savingInstructions ? 'Saving...' : 'Save Instructions'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={
                                sendingFollowUp || savingInstructions || !instructionsDraft.trim()
                              }
                              onClick={() => void handleSendAiFollowUp()}
                              className="px-3 py-1.5 text-[11px] font-medium text-[#075E54] bg-white border border-emerald-300 hover:bg-emerald-50 rounded-md transition-colors flex items-center gap-1.5 disabled:opacity-45"
                            >
                              <Send className="w-3 h-3" />
                              <span>
                                {sendingFollowUp ? 'Sending Follow-up...' : 'Send AI Follow-up Now'}
                              </span>
                            </button>
                            {(activeConv.customInstructions || instructionsDraft) && (
                              <button
                                type="button"
                                disabled={savingInstructions || sendingFollowUp}
                                onClick={() => void handleClearInstructions()}
                                className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors disabled:opacity-45"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                          {activeConv.customInstructionsUpdatedAt && (
                            <span className="text-[10px] text-slate-500 tabular-nums">
                              Updated {activeConv.customInstructionsUpdatedAt}
                            </span>
                          )}
                        </div>
                        {instructionsFeedback && (
                          <p
                            className={`text-[11px] font-medium ${
                              instructionsFeedback.type === 'success'
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }`}
                          >
                            {instructionsFeedback.text}
                          </p>
                        )}
                      </form>
                    )}
                  </div>

                  {/* Returning Visitor History (linked by verified email across Website & WhatsApp) */}
                  {priorChats.length > 0 && activeNormalizedEmail && (
                    <div className="bg-emerald-50/50 border-b border-emerald-200/80 px-4 sm:px-5 py-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setHistoryOpen((prev) => !prev)}
                        className="w-full min-h-[34px] flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <History className="w-3.5 h-3.5 text-[#075E54] shrink-0" />
                          <span className="text-xs font-semibold text-slate-800 truncate">
                            Client History ({priorChats.length} previous{' '}
                            {priorChats.length === 1 ? 'chat' : 'chats'})
                          </span>
                          <span className="hidden sm:inline text-[11px] text-slate-600 truncate">
                            · Returning client ({activeNormalizedEmail})
                          </span>
                        </div>
                        <span className="text-slate-500 shrink-0">
                          {historyOpen ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {historyOpen && (
                        <div className="mt-2 space-y-1.5 max-h-44 overflow-y-auto pr-1">
                          {priorChats.map((prevConv) => {
                            const prevLastMsg = prevConv.messages[prevConv.messages.length - 1];
                            const prevChannelLabel =
                              prevConv.channel === 'website' ? 'Website' : 'WhatsApp';
                            const prevDate =
                              formatHistoryDate(prevConv.lastActiveAt) ||
                              prevLastMsg?.timestamp ||
                              '';
                            return (
                              <div
                                key={prevConv.phone}
                                className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-3 py-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-[11px] font-medium text-slate-900 truncate">
                                    {prevChannelLabel}
                                    {prevDate ? ` · ${prevDate}` : ''}
                                    {prevConv.leadProfile?.subject
                                      ? ` · ${prevConv.leadProfile.subject}`
                                      : ''}
                                    {prevConv.leadProfile?.academicLevel
                                      ? ` · ${prevConv.leadProfile.academicLevel}`
                                      : ''}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {prevLastMsg?.text || `${prevConv.messages.length} messages`}
                                  </p>
                                </div>
                                {onOpenConversation && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenConversation(
                                        prevConv.phone,
                                        prevConv.channel === 'website' ? 'website' : 'whatsapp'
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px] font-medium text-[#075E54] bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md shrink-0"
                                  >
                                    Open Thread
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Messages */}
                  <div className="flex-1 overflow-y-auto bg-slate-50/70 p-4 space-y-3">
                    {activeConv.messages.map((msg) => {
                      const isVisitor = msg.role === 'user';
                      const mediaKind = getEffectiveMediaKind(msg);
                      const mediaBroken = Boolean(brokenMediaIds[msg.id]);
                      const safeMediaUrl = isSafeMediaUrl(msg.mediaUrl) ? msg.mediaUrl : null;
                      const hasPlayableMedia = Boolean(safeMediaUrl && !mediaBroken);

                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isVisitor ? 'justify-start' : 'justify-end'}`}
                        >
                          <div
                            className={`max-w-[80%] rounded-xl px-3.5 py-2.5 border ${
                              isVisitor
                                ? 'bg-white border-slate-200 rounded-tl-sm'
                                : msg.role === 'human_agent'
                                ? 'bg-sky-50 border-sky-200 rounded-tr-sm'
                                : 'bg-[#D9FDD3] border-[#BDE6B6] rounded-tr-sm'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 mb-1">
                              <span className="font-semibold text-slate-700">
                                {isVisitor
                                  ? activeConv.contactName
                                  : msg.role === 'human_agent'
                                  ? 'Human Coordinator'
                                  : msg.aiModelUsed
                                  ? `${agentName} AI (${msg.aiModelUsed})`
                                  : `${agentName} AI`}
                              </span>
                            </div>

                            {hasPlayableMedia && safeMediaUrl && (
                              <div className="mb-2">
                                {(mediaKind === 'image' || mediaKind === 'sticker') && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setLightboxMedia({
                                        url: safeMediaUrl,
                                        name: msg.attachmentName,
                                      })
                                    }
                                    className="block group relative rounded-lg overflow-hidden focus:outline-none focus:ring-2 focus:ring-emerald-700/40"
                                    title="Click to view full size"
                                  >
                                    <img
                                      src={safeMediaUrl}
                                      alt={msg.attachmentName || 'Uploaded image'}
                                      loading="lazy"
                                      onError={() =>
                                        setBrokenMediaIds((prev) => ({ ...prev, [msg.id]: true }))
                                      }
                                      className="max-h-72 w-auto max-w-full rounded-lg object-cover border border-slate-200/80 transition-opacity group-hover:opacity-95"
                                    />
                                  </button>
                                )}

                                {mediaKind === 'video' && (
                                  <video
                                    src={safeMediaUrl}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    onError={() =>
                                      setBrokenMediaIds((prev) => ({ ...prev, [msg.id]: true }))
                                    }
                                    className="rounded-lg max-h-64 w-full bg-black"
                                  />
                                )}

                                {mediaKind === 'audio' && (
                                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                                    <Volume2 className="w-4 h-4 text-[#075E54] shrink-0" />
                                    <audio
                                      src={safeMediaUrl}
                                      controls
                                      preload="metadata"
                                      onError={() =>
                                        setBrokenMediaIds((prev) => ({ ...prev, [msg.id]: true }))
                                      }
                                      className="h-8 w-56 max-w-full"
                                    />
                                  </div>
                                )}

                                {mediaKind === 'document' && (
                                  <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <FileText className="w-4 h-4 text-[#075E54] shrink-0" />
                                      <div className="min-w-0">
                                        <p className="text-xs font-medium text-slate-800 truncate">
                                          {msg.attachmentName || 'Uploaded File'}
                                        </p>
                                        {msg.mediaMimeType && (
                                          <p className="text-[10px] text-slate-500 uppercase truncate">
                                            {msg.mediaMimeType}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <a
                                        href={safeMediaUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded flex items-center gap-1"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        <span>Open</span>
                                      </a>
                                      <a
                                        href={safeMediaUrl}
                                        download={msg.attachmentName || true}
                                        className="px-2 py-1 text-[11px] font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded flex items-center gap-1"
                                      >
                                        <Download className="w-3 h-3" />
                                        <span>Save</span>
                                      </a>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {(mediaBroken || (!safeMediaUrl && msg.attachmentName)) && (
                              <div className="flex items-center gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 mb-1.5">
                                <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span className="font-medium truncate">
                                  {msg.attachmentName || 'Attachment'}
                                </span>
                                {mediaBroken && (
                                  <span className="text-slate-400 shrink-0">(unavailable)</span>
                                )}
                              </div>
                            )}

                            {msg.text && msg.text.trim().length > 0 && (
                              <WhatsAppText text={msg.text} />
                            )}

                            <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[11px] text-slate-500">
                              <span className="tabular-nums">{msg.timestamp}</span>
                              {!isVisitor && (
                                <span className="text-emerald-700 font-medium">· Delivered to Widget</span>
                              )}
                            </div>

                            {!isVisitor && msg.aiError && (
                              <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-900 bg-amber-50/90 border border-amber-200 rounded-md px-2 py-1 text-left">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                                <span className="break-words">
                                  AI fallback used: {msg.aiError}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <div ref={endRef} />
                  </div>

                  {/* Manual Human Coordinator Reply Composer */}
                  <div className="bg-[#F0F2F5] border-t border-slate-200 px-3 pt-2 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] space-y-2 shrink-0">
                    {composerError && (
                      <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
                        {composerError}
                      </p>
                    )}

                    {isRecording && (
                      <div className="flex items-center justify-between gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2.5 h-2.5 rounded-full bg-red-600 shrink-0" />
                          <span className="text-xs font-semibold text-red-900">
                            Recording voice note
                          </span>
                          <span className="text-xs font-mono text-red-700 tabular-nums">
                            {formatRecordingDuration(recordingSeconds)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStopRecording(true)}
                            className="min-h-[36px] px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStopRecording(false)}
                            className="min-h-[36px] px-3 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center gap-1"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>Stop &amp; Preview</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {pendingMedia && !isRecording && (
                      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white border border-slate-200 rounded-xl px-3 py-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {pendingMedia.kind === 'image' && pendingMedia.previewUrl ? (
                            <img
                              src={pendingMedia.previewUrl}
                              alt={pendingMedia.name}
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                            />
                          ) : pendingMedia.kind === 'audio' ? (
                            <Volume2 className="w-4 h-4 text-[#075E54] shrink-0" />
                          ) : pendingMedia.kind === 'video' ? (
                            <Film className="w-4 h-4 text-[#075E54] shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-[#075E54] shrink-0" />
                          )}

                          {pendingMedia.kind === 'audio' && pendingMedia.previewUrl ? (
                            <audio
                              src={pendingMedia.previewUrl}
                              controls
                              className="h-8 w-full sm:w-56 max-w-full"
                            />
                          ) : (
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-slate-900 truncate">
                                {pendingMedia.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {pendingMedia.kind} · {pendingMedia.sizeLabel}
                              </p>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={clearPendingMedia}
                          aria-label="Remove attachment"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <form onSubmit={handleManualSubmit} className="flex items-center gap-1.5 sm:gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept={OUTBOUND_MEDIA_ACCEPT}
                        onChange={(e) => void handleFileChange(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={sendingReply || isRecording}
                        onClick={() => fileInputRef.current?.click()}
                        title="Attach photo, video, audio, or PDF/DOCX"
                        aria-label="Attach media or document"
                        className="min-h-[44px] min-w-[44px] bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl lg:rounded-lg flex items-center justify-center shrink-0 transition-colors disabled:opacity-45"
                      >
                        <Paperclip className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={sendingReply}
                        onClick={() => {
                          if (isRecording) {
                            handleStopRecording(false);
                          } else {
                            void handleStartRecording();
                          }
                        }}
                        title={isRecording ? 'Stop recording' : 'Record voice message'}
                        aria-label={isRecording ? 'Stop voice recording' : 'Record voice message'}
                        className={`min-h-[44px] min-w-[44px] rounded-xl lg:rounded-lg border flex items-center justify-center shrink-0 transition-colors disabled:opacity-45 ${
                          isRecording
                            ? 'bg-red-600 border-red-600 text-white hover:bg-red-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {isRecording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
                      </button>
                      <input
                        type="text"
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        disabled={pendingMedia?.kind === 'audio'}
                        placeholder={
                          pendingMedia?.kind === 'audio'
                            ? 'Voice note ready — tap Send Voice'
                            : pendingMedia
                            ? 'Add optional caption...'
                            : `Reply live to ${activeConv.contactName}...`
                        }
                        className="flex-1 min-w-0 min-h-[44px] bg-white border border-slate-200 rounded-xl lg:rounded-lg px-3.5 py-2 text-[16px] sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700 disabled:bg-slate-50 disabled:text-slate-500"
                      />
                      <button
                        type="submit"
                        disabled={sendingReply || isRecording || (!replyDraft.trim() && !pendingMedia)}
                        aria-label="Send reply"
                        className="min-h-[44px] min-w-[44px] px-3.5 sm:px-4 py-2 bg-[#075E54] hover:bg-[#064E46] text-white text-xs font-medium rounded-xl lg:rounded-lg transition-colors flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45"
                      >
                        <Send className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        <span className="hidden sm:inline">
                          {sendingReply
                            ? 'Sending...'
                            : pendingMedia?.kind === 'audio'
                            ? 'Send Voice'
                            : pendingMedia
                            ? 'Send Media'
                            : 'Send Reply'}
                        </span>
                      </button>
                    </form>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {/* Fullscreen Image Lightbox */}
      {lightboxMedia && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxMedia(null)}
          className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-[92vw] max-h-[90vh] flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between gap-4 text-white">
              <span className="text-xs font-medium truncate">
                {lightboxMedia.name || 'Uploaded Image'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxMedia.url}
                  download={lightboxMedia.name || 'website-upload'}
                  className="px-3 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/20 text-white rounded-lg flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxMedia(null)}
                  aria-label="Close image preview"
                  className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxMedia.url}
              alt={lightboxMedia.name || 'Uploaded image preview'}
              className="max-h-[80vh] max-w-[90vw] object-contain rounded-lg shadow-2xl bg-slate-900"
            />
          </div>
        </div>
      )}
    </div>
  );
};
