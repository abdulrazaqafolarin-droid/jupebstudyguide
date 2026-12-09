import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { useState, useRef, useCallback, useEffect } from 'react';
import { formatVoiceNoteDuration } from '@/lib/voice-note';
import { claimVoiceNotePlayback, releaseVoiceNotePlayback } from '@/lib/voice-note-audio';

interface VoiceRecorderProps {
  waveform: number[];
  duration: number;
  isLocked: boolean;
  isSending: boolean;
  isStarting?: boolean;
  error?: string | null;
  previewUrl?: string | null;
  dragX?: number;
  dragY?: number;
  isDragging?: boolean;
  onSend: () => void;
  onCancel: () => void;
  onLock: () => void;
}

const formatTime = formatVoiceNoteDuration;

export function VoiceRecorder({
  waveform,
  duration,
  isLocked,
  isSending,
  isStarting = false,
  error,
  previewUrl,
  dragX = 0,
  dragY = 0,
  isDragging = false,
  onSend,
  onCancel,
  onLock,
}: VoiceRecorderProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const reduceMotion = useReducedMotion();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioProgress, setAudioProgress] = useState(0);

  const togglePlay = useCallback(() => {
    if (!previewUrl) return;
    if (isPlaying) {
      audioRef.current?.pause();
      setIsPlaying(false);
      return;
    }

    if (!audioRef.current) {
      const audio = new Audio(previewUrl);
      audio.preload = 'metadata';
      audio.addEventListener('timeupdate', () => {
        if (audio.duration) setAudioProgress(audio.currentTime / audio.duration);
      });
      audio.addEventListener('error', () => {
        releaseVoiceNotePlayback(audio);
        setIsPlaying(false);
      });
      audio.addEventListener('ended', () => {
        releaseVoiceNotePlayback(audio);
        setIsPlaying(false);
        setAudioProgress(0);
        audio.currentTime = 0;
      });
      audio.addEventListener('pause', () => {
        releaseVoiceNotePlayback(audio);
        setIsPlaying(false);
      });
      audio.onerror = () => setIsPlaying(false);
      audioRef.current = audio;
    }

    const audio = audioRef.current;
    if (audio.ended) audio.currentTime = 0;
    claimVoiceNotePlayback(audio);
    void audio.play().then(() => setIsPlaying(true)).catch(() => {
      releaseVoiceNotePlayback(audio);
      setIsPlaying(false);
    });
  }, [previewUrl, isPlaying]);

  useEffect(() => {
    if (!isLocked) {
      audioRef.current?.pause();
      audioRef.current = null;
      setIsPlaying(false);
      setAudioProgress(0);
    }
  }, [isLocked]);

  // Release the preview element on unmount so its listeners/buffer die with it.
  useEffect(() => {
    const ref = audioRef;
    return () => {
      if (ref.current) {
        ref.current.pause();
        releaseVoiceNotePlayback(ref.current);
      }
      ref.current = null;
    };
  }, []);
  const cancelRatio = Math.min(1, Math.max(0, -dragX / 110));
  const lockRatio = Math.min(1, Math.max(0, -dragY / 90));
  const isCancelling = cancelRatio > 0.6;

  if (isStarting) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        className="flex items-center gap-3 px-4 py-3 min-h-[62px]"
        role="status"
        aria-live="polite"
      >
        <motion.div
          animate={reduceMotion ? { rotate: 0 } : { rotate: 360 }}
          transition={{ repeat: reduceMotion ? 0 : Infinity, duration: 1, ease: 'linear' }}
          className="w-5 h-5 rounded-full border-2 border-primary border-t-transparent shrink-0"
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium">Starting microphone…</p>
          <p className="text-[11px] text-muted-foreground">Keep holding to record. Release to send.</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-secondary transition-colors"
          aria-label="Cancel microphone start"
        >
          Cancel
        </button>
      </motion.div>
    );
  }

  if (isSending) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center gap-3 px-4 py-3"
      >
        <motion.div
          animate={reduceMotion ? { rotate: 0 } : { rotate: 360 }}
          transition={{ repeat: reduceMotion ? 0 : Infinity, duration: 1, ease: 'linear' }}
          className="w-4 h-4 rounded-full border-2 border-primary border-t-transparent shrink-0"
          role="status"
          aria-label="Sending voice note"
        />
        <span className="text-sm text-muted-foreground">Sending voice note...</span>
      </motion.div>
    );
  }

  if (isLocked) {
    return (
      <div className="space-y-1">
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 350, damping: 25 }}
        className="flex items-center gap-2 px-3 py-2"
      >
        <button
          onClick={onCancel}
          className="shrink-0 w-[46px] h-[46px] rounded-full bg-card border border-border/30 flex items-center justify-center shadow-sm hover:scale-105 active:scale-95 transition-transform"
          aria-label="Delete recording"
        >
          <svg viewBox="0 0 24 24" strokeWidth="2" fill="none" stroke="currentColor" width="19" height="19" className="text-destructive">
            <polyline points="3,6 5,6 21,6"/>
            <path d="M19,6l-1,14H6L5,6"/>
            <path d="M10,11v6m4-6v6"/>
            <path d="M9,6V4h6v2"/>
          </svg>
        </button>

        <div className="flex-1 flex items-center gap-2.5 h-[46px] rounded-2xl bg-card border border-border/30 shadow-sm px-3.5">
          <button
            onClick={togglePlay}
            className="shrink-0 w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center hover:bg-primary/20 transition-colors"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <svg viewBox="0 0 24 24" fill="hsl(var(--primary))" width="12" height="12">
                <rect x="6" y="4" width="4" height="16"/>
                <rect x="14" y="4" width="4" height="16"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="hsl(var(--primary))" width="12" height="12">
                <polygon points="5,3 19,12 5,21"/>
              </svg>
            )}
          </button>
          <div className="flex-1 h-1 rounded-full bg-border/40 overflow-hidden">
            <div
              className="h-full rounded-full bg-primary transition-all duration-150"
              style={{ width: `${audioProgress * 100}%` }}
            />
          </div>
          <span className="text-sm font-mono tabular-nums font-semibold min-w-[38px] shrink-0">
            {formatTime(duration)}
          </span>
        </div>

        <button
          onClick={onSend}
          className="shrink-0 w-[46px] h-[46px] rounded-full bg-primary flex items-center justify-center shadow-sm hover:scale-105 active:scale-95 transition-transform"
          aria-label="Send voice note"
        >
          <svg viewBox="0 0 24 24" fill="white" width="20" height="20">
            <path d="M22 2L11 13"/>
            <polygon points="22,2 15,22 11,13 2,9"/>
          </svg>
        </button>
      </motion.div>
      {error && (
        <motion.p
          initial={{ opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          className="px-4 pb-1 text-xs text-destructive"
          role="alert"
        >
          {error} Your recording is safe. Tap send to retry.
        </motion.p>
      )}
      </div>
    );
  }

  return (
    <div className="relative" style={{ touchAction: 'none' }}>
      {/* Recording capsule */}
      <motion.div
        initial={{ opacity: 0, scaleX: 0.6, x: '30%' }}
        animate={{
          opacity: 0.55 + (1 - cancelRatio) * 0.45,
          scaleX: 1,
          x: `${Math.min(0, dragX * 0.55)}px`,
          scale: isDragging ? 1.015 : 1,
        }}
        transition={{ type: 'spring', stiffness: 300, damping: 24 }}
        className="flex items-center gap-2.5 h-[46px] rounded-2xl bg-card border border-border/30 shadow-md px-3.5 overflow-hidden relative mx-3"
        style={{ transformOrigin: 'right center' }}
      >
        {/* Trash hint */}
        <motion.div
          animate={{ opacity: Math.max(0, (cancelRatio - 0.35) * 2.5) }}
          className="absolute left-3 flex items-center gap-1.5 text-destructive text-xs pointer-events-none"
        >
          <svg viewBox="0 0 24 24" strokeWidth="2" fill="none" stroke="currentColor" width="15" height="15">
            <polyline points="3,6 5,6 21,6"/>
            <path d="M19,6l-1,14H6L5,6"/>
            <path d="M10,11v6m4-6v6"/>
            <path d="M9,6V4h6v2"/>
          </svg>
          Cancel
        </motion.div>

        <motion.div
          className="w-2 h-2 rounded-full bg-destructive shrink-0"
          animate={reduceMotion ? { opacity: 1 } : { opacity: [1, 0.2, 1] }}
          transition={{ repeat: reduceMotion ? 0 : Infinity, duration: 1.1, ease: 'easeInOut' }}
        />

        <span className="text-sm font-mono tabular-nums font-semibold min-w-[38px] shrink-0">
          {formatTime(duration)}
        </span>

        <div className="flex items-center gap-[2px] h-7 flex-1 overflow-hidden justify-center">
          {waveform.map((h, i) => (
            <motion.div
              key={i}
              className="w-[3px] rounded-full shrink-0"
              style={{ backgroundColor: 'hsl(var(--primary))' }}
              animate={{ height: `${Math.max(2, h)}px` }}
              transition={{ type: 'spring', stiffness: 200, damping: 18 }}
            />
          ))}
        </div>

        <motion.div
          animate={{ opacity: Math.max(0, 1 - cancelRatio * 1.5) }}
          className="flex items-center gap-1 text-muted-foreground/60 text-xs whitespace-nowrap pointer-events-none shrink-0"
        >
          <svg viewBox="0 0 24 24" strokeWidth="2" fill="none" stroke="currentColor" width="14" height="14">
            <polyline points="15,18 9,12 15,6"/>
          </svg>
          Slide to cancel
        </motion.div>

        <button
          onClick={onCancel}
          className="text-muted-foreground/60 hover:text-destructive transition-colors text-lg leading-none p-1 shrink-0 bg-transparent border-none cursor-pointer"
          aria-label="Cancel recording"
        >
          ✕
        </button>
      </motion.div>

      {/* Lock float */}
      <AnimatePresence>
        {lockRatio > 0.05 && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 0.35 + lockRatio * 0.65, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className="absolute right-[calc(12px+46px/2-11px)] -top-14 flex flex-col items-center gap-0 pointer-events-none"
          >
            <div className="w-[13px] h-[10px] border-2 border-muted-foreground border-b-0 rounded-t-[7px]" />
            <div className={cn(
              'w-[22px] h-[18px] border-2 rounded-[5px] flex items-center justify-center',
              lockRatio > 0.85 ? 'bg-muted-foreground border-muted-foreground' : 'border-muted-foreground'
            )}>
              <div className={cn(
                'w-full h-full rounded-[3px]',
                lockRatio > 0.85 ? 'bg-muted-foreground' : 'bg-transparent'
              )} />
            </div>
            <span className="text-[10px] text-muted-foreground mt-0.5" style={{ opacity: 0.5 + lockRatio * 0.5 }}>↑</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Trash icon below mic when cancelling */}
      <AnimatePresence>
        {isCancelling && (
          <motion.div
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            className="absolute -bottom-6 right-[calc(12px+23px-12px)] pointer-events-none"
          >
            <div className="w-5 h-5 rounded-full bg-destructive/10 flex items-center justify-center">
              <svg viewBox="0 0 24 24" strokeWidth="2" fill="none" stroke="currentColor" width="11" height="11" className="text-destructive">
                <polyline points="3,6 5,6 21,6"/>
                <path d="M19,6l-1,14H6L5,6"/>
                <path d="M10,11v6m4-6v6"/>
                <path d="M9,6V4h6v2"/>
              </svg>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
