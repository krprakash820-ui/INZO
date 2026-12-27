import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  SPLASH_DISPLAY_DURATION_MS,
  SPLASH_FADE_DURATION_MS,
} from '../lib/splashConfig';
import { InzoLogoMark } from './InzoLogo';

interface BrandSplashIntroProps {
  onComplete: () => void;
}

export function BrandSplashIntro({ onComplete }: BrandSplashIntroProps) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const startExitTimer = window.setTimeout(() => {
      setExiting(true);
    }, SPLASH_DISPLAY_DURATION_MS);

    const finishTimer = window.setTimeout(() => {
      onComplete();
    }, SPLASH_DISPLAY_DURATION_MS + SPLASH_FADE_DURATION_MS);

    return () => {
      window.clearTimeout(startExitTimer);
      window.clearTimeout(finishTimer);
    };
  }, [onComplete]);

  const handleStartNow = () => {
    if (exiting) return;
    setExiting(true);
    window.setTimeout(() => {
      onComplete();
    }, 160);
  };

  return (
    <div
      data-testid="brand-splash-intro"
      role="dialog"
      aria-modal="true"
      aria-label="INZO Welcome Launch Screen"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center px-6 bg-slate-950 text-white overflow-hidden transition-all duration-200 ease-out ${
        exiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Subtle warm sunset radial backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[560px] h-[560px] rounded-full blur-3xl opacity-45"
        style={{
          background:
            'radial-gradient(circle, rgba(234,88,12,0.58) 0%, rgba(194,65,12,0.22) 42%, transparent 72%)',
        }}
      />

      <div className="relative z-10 flex flex-col items-center text-center max-w-lg w-full">
        {/* Signature INZO Emblem */}
        <div className="relative flex items-center justify-center">
          <div
            aria-hidden="true"
            className="absolute -inset-4 rounded-[2.2rem] bg-orange-500/20 blur-xl"
          />
          <InzoLogoMark
            size={104}
            variant="sunset"
            className="relative shadow-[0_24px_60px_-14px_rgba(234,88,12,0.6)]"
          />
        </div>

        {/* Crisp INZO Wordmark */}
        <h1
          aria-label="INZO"
          className="mt-8 font-display text-6xl sm:text-7xl font-extrabold tracking-[-0.04em] inline-flex items-baseline justify-center select-none"
        >
          <span className="text-white">IN</span>
          <span className="text-orange-400">ZO</span>
          <span
            aria-hidden="true"
            className="inline-block w-3 h-3 rounded-full bg-amber-300 ml-1 mb-1.5"
          />
        </h1>

        <p className="mt-3 text-sm sm:text-base font-medium text-slate-300 tracking-wide">
          All-India Student Hostels · Homes &amp; Private Rooms
        </p>

        {/* Smooth sunset orange progress track */}
        <div
          aria-hidden="true"
          className="mt-7 w-60 sm:w-72 h-1.5 rounded-full bg-white/10 overflow-hidden"
        >
          <div
            style={
              {
                '--splash-duration': `${SPLASH_DISPLAY_DURATION_MS}ms`,
                background:
                  'linear-gradient(90deg, #fb923c, #ea580c, #fef08a)',
              } as CSSProperties
            }
            className="inzo-bar-progress h-full w-full rounded-full"
          />
        </div>

        <button
          type="button"
          onClick={handleStartNow}
          className="mt-7 inline-flex items-center gap-2 px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shadow-lg shadow-orange-950/50 transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300"
        >
          <span>Explore INZO</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
