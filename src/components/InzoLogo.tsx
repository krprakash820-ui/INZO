import { useId } from 'react';

interface InzoLogoMarkProps {
  /** Pixel width and height of the square emblem */
  size?: number;
  /** 'sunset' uses warm orange-to-terracotta tile; 'dark' uses rich charcoal tile */
  variant?: 'sunset' | 'dark';
  className?: string;
}

/**
 * INZO signature geometric emblem:
 * A clean roof chevron (discovery/travel) framing a warm arched doorway (safe stay)
 * with a glowing keystone dot ("in the zone" community warmth).
 */
export function InzoLogoMark({
  size = 36,
  variant = 'sunset',
  className = '',
}: InzoLogoMarkProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `inzo-bg-${uid}`;
  const roofId = `inzo-roof-${uid}`;
  const glowId = `inzo-glow-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        {variant === 'sunset' ? (
          <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fb923c" />
            <stop offset="48%" stopColor="#ea580c" />
            <stop offset="100%" stopColor="#9a3412" />
          </linearGradient>
        ) : (
          <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#27272a" />
            <stop offset="100%" stopColor="#09090b" />
          </linearGradient>
        )}

        <linearGradient id={roofId} x1="14" y1="14" x2="50" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffedd5" />
          <stop offset="100%" stopColor="#fb923c" />
        </linearGradient>

        <radialGradient id={glowId} cx="50%" cy="38%" r="60%">
          <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </radialGradient>
      </defs>

      {/* Squircle badge frame */}
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${glowId})`} />
      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="15.25"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1.5"
      />

      {/* Crisp geometric pitched roof + side walls */}
      <path
        d="M15 29.5L32 14.5L49 29.5V46C49 48.2091 47.2091 50 45 50H19C16.7909 50 15 48.2091 15 46V29.5Z"
        stroke={variant === 'sunset' ? '#ffffff' : `url(#${roofId})`}
        strokeWidth="4.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Roofline eaves accent */}
      <path
        d="M10.5 32.5L32 13.5L53.5 32.5"
        stroke={variant === 'sunset' ? 'rgba(255,237,213,0.9)' : '#fb923c'}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Warm arched doorway (solid silhouette for unmistakable 16px legibility) */}
      <path
        d="M25.5 50V39.5C25.5 35.9101 28.4101 33 32 33C35.5899 33 38.5 35.9101 38.5 39.5V50H25.5Z"
        fill={variant === 'sunset' ? '#18181b' : '#ffffff'}
      />

      {/* Keystone compass sun dot */}
      <circle
        cx="32"
        cy="25.5"
        r="3.2"
        fill={variant === 'sunset' ? '#fef08a' : '#fb923c'}
      />
    </svg>
  );
}

interface InzoLogoProps {
  /** 'light' = dark ink for light headers; 'dark' = white ink for dark footers/splash */
  tone?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
  markVariant?: 'sunset' | 'dark';
  showTagline?: boolean;
  className?: string;
}

export function InzoLogo({
  tone = 'light',
  size = 'md',
  markVariant = 'sunset',
  showTagline = false,
  className = '',
}: InzoLogoProps) {
  const markSize = size === 'sm' ? 30 : size === 'lg' ? 48 : 36;
  const wordSize =
    size === 'sm'
      ? 'text-[19px]'
      : size === 'lg'
      ? 'text-3xl sm:text-4xl'
      : 'text-[23px]';

  const inColor = tone === 'dark' ? 'text-white' : 'text-slate-900';
  const zoColor = tone === 'dark' ? 'text-orange-400' : 'text-blue-600';
  const dotColor = tone === 'dark' ? 'bg-amber-300' : 'bg-blue-600';
  const taglineColor = tone === 'dark' ? 'text-slate-400' : 'text-slate-500';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <InzoLogoMark size={markSize} variant={markVariant} className="shadow-sm" />
      <span className="flex flex-col leading-none text-left">
        <span
          className={`font-display ${wordSize} font-extrabold tracking-[-0.04em] leading-none inline-flex items-baseline`}
        >
          <span className={inColor}>IN</span>
          <span className={zoColor}>ZO</span>
          <span
            aria-hidden="true"
            className={`inline-block w-1.5 h-1.5 rounded-full ml-0.5 mb-0.5 ${dotColor}`}
          />
        </span>
        {showTagline && (
          <span
            className={`mt-1 text-[9px] font-bold uppercase tracking-[0.18em] ${taglineColor}`}
          >
            Stays &amp; Homes
          </span>
        )}
      </span>
    </span>
  );
}
