export interface KnowledgeBaseFaqItem {
  id: string;
  category: string;
  question: string;
  keywords?: string;
  answer: string;
  enabled: boolean;
}

export interface KnowledgeBaseConfig {
  agentName: string;
  businessName: string;
  website: string;
  coreServices: string;
  subjectsCovered: string;
  operatingHours: string;
  pricingPolicy: string;
  bookingLink: string;
  paymentMethods: string;
  additionalNotes: string;
  includeHandoffTag: boolean;
  faqItems?: KnowledgeBaseFaqItem[];
}

export interface LeadProfile {
  subject: string | null;
  academicLevel: string | null;
  goalTimeline: string | null;
  language: string;
  qualificationComplete: boolean;
}

export interface WhatsAppCompliance {
  noHeadings: boolean;
  noTables: boolean;
  noHtml: boolean;
  conciseLength: boolean;
  hasClearNextStep: boolean;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeLabel: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  attachment?: ChatAttachment;
  handoffRequired?: boolean;
  handoffReason?: string | null;
  compliance?: WhatsAppCompliance;
}

export interface EscalationTicket {
  id: string;
  createdAt: string;
  clientPhone?: string;
  clientName?: string;
  clientSummary: string;
  reason: string;
  language: string;
  status: 'Pending' | 'Resolved';
  transcript: Array<{
    role: 'user' | 'assistant' | 'human_agent';
    text: string;
    timestamp: string;
  }>;
}

export interface LiveConversationMessage {
  id: string;
  waMessageId?: string;
  role: 'user' | 'assistant' | 'human_agent';
  text: string;
  timestamp: string;
  deliveryStatus?:
    | 'sent'
    | 'delivered'
    | 'read'
    | 'simulated'
    | 'failed'
    | 'skipped_self';
  deliveryError?: string;
  aiError?: string;
  aiModelUsed?: string;
  attachmentName?: string;
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaKind?: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mediaDownloadFailed?: boolean;
  handoffTriggered?: boolean;
}

export interface ReplyMediaAttachment {
  name: string;
  mimeType: string;
  base64Data: string;
  isVoiceNote?: boolean;
}

export interface LiveConversation {
  phone: string;
  channel?: 'whatsapp' | 'website';
  contactName: string;
  visitorEmail?: string;
  visitorPhone?: string;
  pageUrl?: string;
  lastActiveAt: string;
  aiPaused: boolean;
  handoffReason: string | null;
  customInstructions?: string;
  customInstructionsUpdatedAt?: string;
  leadProfile: LeadProfile;
  messages: LiveConversationMessage[];
}

export interface WhatsAppVerifyResult {
  connected: boolean;
  verifiedPhoneNumberId?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  checkedAt: string;
  error?: string;
}

export interface WebhookTrafficEntry {
  id: string;
  timestamp: string;
  method: 'GET' | 'POST';
  status: number;
  event:
    | 'verify_ok'
    | 'verify_failed'
    | 'signature_mismatch'
    | 'messages_received'
    | 'statuses_only'
    | 'ignored';
  detail: string;
}

export interface AdminNotificationSettings {
  enabled: boolean;
  phone: string;
  lastAttempt?: {
    at: string;
    status: 'sent' | 'simulated' | 'failed' | 'skipped_same_number' | 'skipped_self';
    recipientPhone: string;
    fromPhone: string;
    fromName: string;
    error?: string;
  } | null;
}

export interface WhatsAppConnectionStatus {
  configured: boolean;
  hasGeminiKey: boolean;
  hasAccessToken: boolean;
  hasPhoneNumberId: boolean;
  phoneNumberIdValid: boolean;
  phoneNumberIdWarning: string | null;
  activePhoneNumberId: string | null;
  phoneNumberIdSource: 'dashboard' | 'env' | 'none';
  hasVerifyToken: boolean;
  hasAppSecret: boolean;
  appSecretFormatWarning?: string | null;
  envHygieneClean: boolean;
  envHygieneIssues: string[];
  webhookPath: string;
  graphApiVersion: string;
  lastVerification: WhatsAppVerifyResult | null;
  recentWebhookEvents?: WebhookTrafficEntry[];
  adminNotification?: AdminNotificationSettings;
  allowedWidgetOrigins?: string[];
}

export interface ChatApiRequest {
  config: KnowledgeBaseConfig;
  messages: Array<{
    role: 'user' | 'assistant';
    text: string;
    attachment?: {
      name: string;
      mimeType: string;
      base64Data: string;
    };
  }>;
  currentLead: LeadProfile;
}

export interface ChatApiResponse {
  reply: string;
  handoffRequired: boolean;
  handoffReason: string | null;
  leadProfile: LeadProfile;
  mediaRelevance?: 'relevant' | 'irrelevant_or_spam' | 'unreadable' | 'none';
  mediaSummary?: string | null;
  modelUsed?: string;
}
