import type { ReplyMediaAttachment } from '../types/agent';

export const MAX_OUTBOUND_MEDIA_BYTES = 12 * 1024 * 1024;

export const ALLOWED_OUTBOUND_MIME_SET = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/3gpp',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

export const OUTBOUND_MEDIA_ACCEPT =
  'image/jpeg,image/png,image/webp,video/mp4,video/3gpp,audio/ogg,audio/mpeg,audio/mp4,audio/aac,audio/wav,.ogg,.mp3,.m4a,.wav,.pdf,.docx,.doc,.txt';

export interface PendingOutboundMedia extends ReplyMediaAttachment {
  kind: 'image' | 'video' | 'audio' | 'document';
  sizeLabel: string;
  previewUrl?: string;
}

export function normalizeMediaMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/opus') return 'audio/ogg';
  return base;
}

export function inferMediaKind(mimeType: string): 'image' | 'video' | 'audio' | 'document' {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'document';
}

export function formatBytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRecordingDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/ogg;codecs=opus',
    'audio/webm;codecs=opus',
    'audio/mp4',
    'audio/webm',
  ];
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

export function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => {
      reject(new Error('Could not read the selected media file.'));
    };
    reader.readAsDataURL(blob);
  });
}

export async function prepareFileAttachment(file: File): Promise<PendingOutboundMedia> {
  const normalizedMime = normalizeMediaMime(file.type || '');
  const lowerName = file.name.toLowerCase();

  let effectiveMime = normalizedMime;
  if (!effectiveMime) {
    if (lowerName.endsWith('.ogg') || lowerName.endsWith('.opus')) effectiveMime = 'audio/ogg';
    else if (lowerName.endsWith('.mp3')) effectiveMime = 'audio/mpeg';
    else if (lowerName.endsWith('.m4a')) effectiveMime = 'audio/mp4';
    else if (lowerName.endsWith('.wav')) effectiveMime = 'audio/wav';
    else if (lowerName.endsWith('.mp4')) effectiveMime = 'video/mp4';
    else if (lowerName.endsWith('.pdf')) effectiveMime = 'application/pdf';
    else if (lowerName.endsWith('.docx'))
      effectiveMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    else if (lowerName.endsWith('.doc')) effectiveMime = 'application/msword';
    else if (lowerName.endsWith('.txt')) effectiveMime = 'text/plain';
  }

  if (!effectiveMime || !ALLOWED_OUTBOUND_MIME_SET.has(effectiveMime)) {
    throw new Error(
      'Unsupported file format. Supported: JPG, PNG, WebP, MP4, 3GP, OGG, MP3, M4A, AAC, WAV, PDF, DOCX, DOC, TXT.'
    );
  }
  if (file.size <= 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > MAX_OUTBOUND_MEDIA_BYTES) {
    throw new Error('Media file exceeds the 12 MB WhatsApp upload limit.');
  }

  const base64Data = await readBlobAsBase64(file);
  const kind = inferMediaKind(effectiveMime);
  const previewUrl =
    kind === 'image' || kind === 'audio' || kind === 'video'
      ? URL.createObjectURL(file)
      : undefined;

  return {
    name: file.name,
    mimeType: effectiveMime,
    base64Data,
    kind,
    sizeLabel: formatBytesLabel(file.size),
    previewUrl,
    isVoiceNote: kind === 'audio',
  };
}
