import { useId } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

export type MascotState =
  | "idle"
  | "listening"
  | "thinking"
  | "happy"
  | "encouraging"
  | "concerned"
  | "sleeping";

interface MascotProps {
  state?: MascotState;
  size?: number;
  className?: string;
  /** Decorative mascots are hidden from assistive technology. */
  decorative?: boolean;
  label?: string;
}

/**
 * Kito — an original chalk-sprite companion for Rutex.
 *
 * The character is deliberately simple geometry: a warm chalk body, a teal
 * scarf, a gold study star and expressive eyes. Every state is drawn from the
 * same shapes so the mascot never flickers between different artwork when the
 * tutor moves from idle to thinking to celebrating.
 */
export function Mascot({
  state = "idle",
  size = 48,
  className,
  decorative = true,
  label = "Kito, your study companion",
}: MascotProps) {
  const reduceMotion = useReducedMotion();
  const rawId = useId().replace(/[:]/g, "");
  const bodyGradient = `kito-body-${rawId}`;
  const scarfGradient = `kito-scarf-${rawId}`;
  const glowGradient = `kito-glow-${rawId}`;

  const isThinking = state === "thinking";
  const isHappy = state === "happy" || state === "encouraging";
  const isConcerned = state === "concerned";
  const isListening = state === "listening";
  const isSleeping = state === "sleeping";

  const bodyAnimation = reduceMotion
    ? {}
    : isThinking
      ? { y: [0, -2.5, 0], rotate: [0, -1.2, 1.2, 0] }
      : isHappy
        ? { y: [0, -5, 0], rotate: [0, 2, -2, 0] }
        : isSleeping
          ? { y: [0, 1, 0], rotate: [0, -1, 0] }
          : { y: [0, -2, 0] };

  return (
    <motion.span
      className={cn("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
      animate={bodyAnimation}
      transition={
        reduceMotion
          ? { duration: 0 }
          : isThinking
            ? { duration: 2.4, repeat: Infinity, ease: "easeInOut" }
            : isHappy
              ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" }
              : { duration: 3.8, repeat: Infinity, ease: "easeInOut" }
      }
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
    >
      <svg
        viewBox="0 0 96 96"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible drop-shadow-[0_5px_10px_rgba(0,0,0,0.16)]"
      >
        <defs>
          <linearGradient id={bodyGradient} x1="22" y1="14" x2="74" y2="84" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFE7A8" />
            <stop offset="0.52" stopColor="#F6C453" />
            <stop offset="1" stopColor="#E3A22E" />
          </linearGradient>
          <linearGradient id={scarfGradient} x1="26" y1="62" x2="74" y2="84" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2DD4BF" />
            <stop offset="1" stopColor="#0F766E" />
          </linearGradient>
          <radialGradient id={glowGradient} cx="0" cy="0" r="1" gradientTransform="translate(48 46) rotate(90) scale(38)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FDE68A" stopOpacity="0.55" />
            <stop offset="1" stopColor="#FDE68A" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="48" cy="46" r="38" fill={`url(#${glowGradient})`} />

        {/* ears */}
        <motion.path
          d="M25 35C19 22 22 14 30 14C36 14 40 21 41 30L25 35Z"
          fill={`url(#${bodyGradient})`}
          stroke="#B7791F"
          strokeWidth="1.4"
          animate={reduceMotion ? {} : isListening ? { rotate: [0, -4, 0] } : {}}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "34px 34px" }}
        />
        <motion.path
          d="M71 35C77 22 74 14 66 14C60 14 56 21 55 30L71 35Z"
          fill={`url(#${bodyGradient})`}
          stroke="#B7791F"
          strokeWidth="1.4"
          animate={reduceMotion ? {} : isListening ? { rotate: [0, 4, 0] } : {}}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "62px 34px" }}
        />
        <path d="M29 27C27 22 28 19 31 19C34 19 36 22 36 27L29 27Z" fill="#F59E0B" opacity="0.55" />
        <path d="M67 27C69 22 68 19 65 19C62 19 60 22 60 27L67 27Z" fill="#F59E0B" opacity="0.55" />

        {/* body */}
        <path
          d="M48 17C65.7 17 80 31.3 80 49C80 68.9 65.7 82 48 82C30.3 82 16 68.9 16 49C16 31.3 30.3 17 48 17Z"
          fill={`url(#${bodyGradient})`}
          stroke="#B7791F"
          strokeWidth="1.8"
        />

        {/* chalk smudges */}
        <path d="M28 58C33 54 39 53 44 55" stroke="#FFF7DF" strokeWidth="2.2" strokeLinecap="round" opacity="0.55" />
        <path d="M64 63C60 60 56 59 52 60" stroke="#FFF7DF" strokeWidth="1.8" strokeLinecap="round" opacity="0.4" />

        {/* scarf */}
        <path d="M25 62C31 68 41 71 48 71C55 71 65 68 71 62L68 73C61 79 54 81 48 81C42 81 35 79 28 73L25 62Z" fill={`url(#${scarfGradient})`} />
        <path d="M62 70L68 86L59 83L56 74L62 70Z" fill={`url(#${scarfGradient})`} stroke="#0F766E" strokeWidth="1" />
        <path d="M28 65C35 70 41 72 48 72" stroke="#5EEAD4" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />

        {/* face */}
        <g>
          {isSleeping ? (
            <>
              <path d="M32 47C35 49 39 49 42 47" stroke="#3F2A0F" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M54 47C57 49 61 49 64 47" stroke="#3F2A0F" strokeWidth="2.4" strokeLinecap="round" />
            </>
          ) : isHappy ? (
            <>
              <path d="M31 47C34 43 39 43 42 47" stroke="#3F2A0F" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M54 47C57 43 62 43 65 47" stroke="#3F2A0F" strokeWidth="2.6" strokeLinecap="round" />
            </>
          ) : (
            <>
              <motion.g
                animate={reduceMotion ? {} : { scaleY: [1, 1, 0.12, 1] }}
                transition={{ duration: 0.32, times: [0, 0.82, 0.9, 1], repeat: Infinity, repeatDelay: 4.1, ease: "easeInOut" }}
                style={{ transformOrigin: "37px 47px" }}
              >
                <ellipse cx="37" cy="47" rx="5.2" ry="6.2" fill="#FFFDF6" />
                <motion.circle
                  cx={isThinking ? 37 : isListening ? 38 : 37.4}
                  cy={isThinking ? 44.5 : isConcerned ? 48 : 47.4}
                  r="2.7"
                  fill="#3F2A0F"
                  animate={reduceMotion ? {} : isThinking ? { cx: [37, 38.5, 37] } : {}}
                  transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                />
              </motion.g>
              <motion.g
                animate={reduceMotion ? {} : { scaleY: [1, 1, 0.12, 1] }}
                transition={{ duration: 0.32, times: [0, 0.82, 0.9, 1], repeat: Infinity, repeatDelay: 4.1, ease: "easeInOut", delay: 0.04 }}
                style={{ transformOrigin: "59px 47px" }}
              >
                <ellipse cx="59" cy="47" rx="5.2" ry="6.2" fill="#FFFDF6" />
                <motion.circle
                  cx={isThinking ? 59 : isListening ? 60 : 59.4}
                  cy={isThinking ? 44.5 : isConcerned ? 48 : 47.4}
                  r="2.7"
                  fill="#3F2A0F"
                  animate={reduceMotion ? {} : isThinking ? { cx: [59, 60.5, 59] } : {}}
                  transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                />
              </motion.g>
            </>
          )}
        </g>

        {/* brows */}
        {isConcerned && (
          <>
            <path d="M31 39L41 41" stroke="#3F2A0F" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M65 39L55 41" stroke="#3F2A0F" strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}
        {isThinking && (
          <>
            <path d="M31 38L41 36" stroke="#3F2A0F" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
            <path d="M65 38L55 36" stroke="#3F2A0F" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
          </>
        )}

        {/* mouth */}
        {isConcerned ? (
          <path d="M42 60C45 58 51 58 54 60" stroke="#3F2A0F" strokeWidth="2.2" strokeLinecap="round" />
        ) : isHappy ? (
          <path d="M40 57C43 62 53 62 56 57" stroke="#3F2A0F" strokeWidth="2.4" strokeLinecap="round" />
        ) : (
          <path d="M43 58C45 60 51 60 53 58" stroke="#3F2A0F" strokeWidth="2.2" strokeLinecap="round" />
        )}

        {/* gold study star */}
        <motion.path
          d="M48 26L50.1 31.1L55.6 31.5L51.4 35L52.7 40.4L48 37.5L43.3 40.4L44.6 35L40.4 31.5L45.9 31.1L48 26Z"
          fill="#0F766E"
          stroke="#ECFDF5"
          strokeWidth="1"
          animate={reduceMotion ? {} : isThinking ? { rotate: [0, 8, -8, 0], scale: [1, 1.06, 1] } : {}}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "48px 33px" }}
        />

        {/* thinking dots */}
        {isThinking && !reduceMotion && (
          <g>
            {[0, 1, 2].map((index) => (
              <motion.circle
                key={index}
                cx={74 + index * 6}
                cy={24 - index * 3}
                r="2.2"
                fill="#0F766E"
                animate={{ opacity: [0.2, 1, 0.2], y: [0, -2, 0] }}
                transition={{ duration: 1.1, repeat: Infinity, delay: index * 0.16, ease: "easeInOut" }}
              />
            ))}
          </g>
        )}

        {/* celebration sparkles */}
        {isHappy && !reduceMotion && (
          <g>
            <motion.path
              d="M80 18L81.4 22L85 23.4L81.4 24.8L80 29L78.6 24.8L75 23.4L78.6 22L80 18Z"
              fill="#F59E0B"
              animate={{ scale: [0.7, 1.1, 0.7], opacity: [0.5, 1, 0.5] }}
              transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
              style={{ transformOrigin: "80px 23px" }}
            />
            <motion.path
              d="M14 30L15 33L18 34L15 35L14 38L13 35L10 34L13 33L14 30Z"
              fill="#14B8A6"
              animate={{ scale: [0.7, 1, 0.7], opacity: [0.4, 1, 0.4] }}
              transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
              style={{ transformOrigin: "14px 34px" }}
            />
          </g>
        )}
      </svg>
    </motion.span>
  );
}
