import { useState, useCallback } from 'react';
import { toast } from 'sonner';
import { isPdfFile, normalizedMimeType, prepareTutorAttachment } from '@/lib/ai-attachments';
import { MAX_TUTOR_PDF_BYTES, MAX_TUTOR_PDF_SOURCE_BYTES } from '@/lib/lesson-materials';

export interface Attachment {
  file: File;
  base64: string;
  mimeType: string;
  name: string;
  preview?: string;
}

const VALID_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
];

export function useAttachment() {
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const addAttachment = useCallback(async (file: File) => {
    if (attachment?.preview) {
      URL.revokeObjectURL(attachment.preview);
    }
    const normalizedType = normalizedMimeType(file);
    const validExtension = /\.(pdf|docx|txt|md|markdown|csv|png|jpe?g|webp|gif)$/i.test(file.name);
    const isValid = VALID_TYPES.includes(normalizedType) || normalizedType === 'image/jpg' || validExtension;
    if (!isValid) {
      toast.error('Supported: PDF, DOCX, text, images (PNG, JPG, WebP)');
      return;
    }
    const pdf = isPdfFile(file);
    const maxSize = pdf ? MAX_TUTOR_PDF_SOURCE_BYTES : MAX_TUTOR_PDF_BYTES;
    if (file.size > maxSize) {
      toast.error(
        pdf
          ? 'That PDF is larger than 20 MB. Choose a smaller file or split it.'
          : 'File must be less than 4.5MB',
      );
      return;
    }
    if (file.size === 0) {
      toast.error('File is empty');
      return;
    }

    setIsProcessing(true);
    try {
      const prepared = await prepareTutorAttachment(file);
      const preview = prepared.mimeType.startsWith('image/') ? URL.createObjectURL(prepared.file) : undefined;
      setAttachment({
        file: prepared.file,
        base64: prepared.base64,
        mimeType: prepared.mimeType,
        name: prepared.name,
        preview,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to process file');
    } finally {
      setIsProcessing(false);
    }
  }, [attachment]);

  /** Adopt a file that was already converted (for example a trimmed PDF). */
  const adoptAttachment = useCallback((next: Attachment) => {
    if (attachment?.preview) {
      URL.revokeObjectURL(attachment.preview);
    }
    setAttachment(next);
  }, [attachment]);

  const clearAttachment = useCallback(() => {
    if (attachment?.preview) {
      URL.revokeObjectURL(attachment.preview);
    }
    setAttachment(null);
  }, [attachment]);

  return { attachment, isProcessing, addAttachment, adoptAttachment, clearAttachment };
}
