import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Cloud, Compass, Sunrise, Sunset } from 'lucide-react';
import {
  MONTHLY_WEATHER_SCENES,
  getCurrentMonthIndex,
  getMonthlyWeatherScene,
  stepMonthIndex,
  type CloudLayerSpec,
} from '../lib/monthlyWeatherScene';
import bengaluruLandmarkImg from '../assets/images/hub_bengaluru_landmark_1797786173149.jpg';
import patnaLandmarkImg from '../assets/images/hub_patna_landmark_1797786173982.jpg';
import delhiLandmarkImg from '../assets/images/hub_delhi_landmark_1797786174561.jpg';
import mumbaiLandmarkImg from '../assets/images/hub_mumbai_landmark_1797786174143.jpg';
import jaipurLandmarkImg from '../assets/images/hub_jaipur_landmark_1797786173487.jpg';
import hyderabadLandmarkImg from '../assets/images/hub_hyderabad_landmark_1797786173801.jpg';

export interface CityHubEntry {
  city: string;
  state: string;
  count: number;
}

interface FeaturedLandmarkSpec {
  city: string;
  state: string;
  landmark: string;
  image: string;
  alt: string;
  fallbackGradient: string;
}

const FEATURED_LANDMARKS: FeaturedLandmarkSpec[] = [
  {
    city: 'Bengaluru',
    state: 'Karnataka',
    landmark: 'Vidhana Soudha',
    image: bengaluruLandmarkImg,
    alt: 'Vidhana Soudha in Bengaluru, Karnataka at golden hour',
    fallbackGradient: 'from-amber-900 via-slate-900 to-slate-950',
  },
  {
    city: 'Patna',
    state: 'Bihar',
    landmark: 'Golghar',
    image: patnaLandmarkImg,
    alt: 'Golghar monument and gardens in Patna, Bihar at sunset',
    fallbackGradient: 'from-orange-900 via-stone-900 to-slate-950',
  },
  {
    city: 'Delhi NCR',
    state: 'Delhi',
    landmark: 'India Gate',
    image: delhiLandmarkImg,
    alt: 'India Gate and reflecting pools in New Delhi at sunset',
    fallbackGradient: 'from-yellow-900 via-stone-900 to-slate-950',
  },
  {
    city: 'Mumbai',
    state: 'Maharashtra',
    landmark: 'Gateway of India',
    image: mumbaiLandmarkImg,
    alt: 'Gateway of India overlooking the Arabian Sea in Mumbai, Maharashtra at twilight',
    fallbackGradient: 'from-sky-900 via-slate-900 to-slate-950',
  },
  {
    city: 'Jaipur',
    state: 'Rajasthan',
    landmark: 'Hawa Mahal',
    image: jaipurLandmarkImg,
    alt: 'Hawa Mahal pink sandstone facade in Jaipur, Rajasthan in morning sunlight',
    fallbackGradient: 'from-rose-900 via-orange-950 to-slate-950',
  },
  {
    city: 'Hyderabad',
    state: 'Telangana',
    landmark: 'Charminar',
    image: hyderabadLandmarkImg,
    alt: 'Charminar illuminated at dusk in Hyderabad, Telangana',
    fallbackGradient: 'from-indigo-900 via-slate-900 to-slate-950',
  },
];

const HUB_LANDMARK_LABELS: Record<string, string> = {
  pune: 'Shaniwar Wada',
  kolkata: 'Victoria Memorial',
  chennai: 'Marina Beach',
  kota: 'Chambal Riverfront',
  chandigarh: 'Open Hand Monument',
  ahmedabad: 'Sabarmati Riverfront',
  bhubaneswar: 'Lingaraj Temple',
  indore: 'Rajwada Palace',
  lucknow: 'Bara Imambara',
  guwahati: 'Brahmaputra River',
  kochi: 'Chinese Fishing Nets',
  coimbatore: 'Nilgiri Foothills',
  dehradun: 'Clock Tower',
};

interface ExploreTopHubsStripProps {
  hubs: CityHubEntry[];
  totalHostels: number;
  selectedState: string;
  selectedCity: string;
  hasActiveFilters: boolean;
  onSelectAllIndia: () => void;
  onSelectCity: (city: string, state?: string) => void;
  onResetAllFilters: () => void;
}

export function ExploreTopHubsStrip({
  hubs,
  totalHostels,
  selectedState,
  selectedCity,
  hasActiveFilters,
  onSelectAllIndia,
  onSelectCity,
  onResetAllFilters,
}: ExploreTopHubsStripProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(960);
  const [orbitAngle, setOrbitAngle] = useState(0);
  const angleRef = useRef(0);
  const targetAngleRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartAngleRef = useRef(0);
  const dragMovedRef = useRef(false);
  const resumeTimerRef = useRef<number | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<number>(() => getCurrentMonthIndex());
  const weatherScene = useMemo(() => getMonthlyWeatherScene(selectedMonth), [selectedMonth]);

  const getCloudAnimClass = (speed: CloudLayerSpec['speedClass']) => {
    if (speed === 'slow') return 'inzo-weather-cloud-slow';
    if (speed === 'medium') return 'inzo-weather-cloud-medium';
    return 'inzo-weather-cloud-drift';
  };

  const hubMap = useMemo(() => {
    const map = new Map<string, CityHubEntry>();
    for (const entry of hubs) {
      map.set(entry.city.trim().toLowerCase(), entry);
    }
    return map;
  }, [hubs]);

  const featuredCards = useMemo(
    () =>
      FEATURED_LANDMARKS.map((spec) => {
        const live = hubMap.get(spec.city.trim().toLowerCase());
        return {
          ...spec,
          state: live?.state || spec.state,
          count: live?.count ?? 0,
        };
      }),
    [hubMap]
  );

  const featuredKeySet = useMemo(
    () => new Set(FEATURED_LANDMARKS.map((item) => item.city.trim().toLowerCase())),
    []
  );

  const secondaryHubs = useMemo(
    () => hubs.filter((entry) => !featuredKeySet.has(entry.city.trim().toLowerCase())),
    [hubs, featuredKeySet]
  );

  const isAllIndiaActive = selectedState === 'All States' && selectedCity === 'All Cities';
  const totalSlots = featuredCards.length + 1; // All India + featured cities
  const stepAngle = (Math.PI * 2) / totalSlots;

  // Track responsive stage width so the 3D circle always fits cleanly inside the container
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const updateWidth = () => {
      setStageWidth(Math.max(280, node.clientWidth || 960));
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Rotate smoothly to bring a given slot index to front center
  const rotateToSlot = useCallback(
    (slotIndex: number) => {
      const desiredBase = -slotIndex * stepAngle;
      const current = angleRef.current;
      let delta = desiredBase - current;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      targetAngleRef.current = current + delta;
    },
    [stepAngle]
  );

  const pauseBriefly = useCallback((ms = 2600) => {
    isPausedRef.current = true;
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
    }
    resumeTimerRef.current = window.setTimeout(() => {
      isPausedRef.current = false;
      resumeTimerRef.current = null;
    }, ms);
  }, []);

  const stepOrbit = useCallback(
    (direction: -1 | 1) => {
      const base = targetAngleRef.current ?? angleRef.current;
      targetAngleRef.current = base + direction * stepAngle;
      pauseBriefly(3200);
    },
    [pauseBriefly, stepAngle]
  );

  // Continuous GPU-smooth 3D circular orbit animation (respects prefers-reduced-motion)
  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      let next = angleRef.current;
      let changed = false;

      if (isDraggingRef.current) {
        // Angle updated directly by pointer drag handler
      } else if (targetAngleRef.current !== null) {
        const diff = targetAngleRef.current - next;
        if (Math.abs(diff) < 0.002) {
          next = targetAngleRef.current;
          targetAngleRef.current = null;
        } else {
          next += diff * Math.min(1, dt * 8);
        }
        changed = true;
      } else if (!isPausedRef.current && !prefersReducedMotion) {
        next -= dt * 0.24; // Gentle continuous 3D circle spin (~26s per full orbit)
        changed = true;
      }

      if (changed) {
        angleRef.current = next;
        setOrbitAngle(next);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
      }
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    isDraggingRef.current = true;
    dragMovedRef.current = false;
    dragStartXRef.current = e.clientX;
    dragStartAngleRef.current = angleRef.current;
    targetAngleRef.current = null;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - dragStartXRef.current;
    if (Math.abs(dx) > 8) {
      dragMovedRef.current = true;
    }
    const sensitivity = Math.max(0.0032, Math.min(0.0065, 2.2 / Math.max(stageWidth, 300)));
    const next = dragStartAngleRef.current + dx * sensitivity;
    angleRef.current = next;
    setOrbitAngle(next);
  };

  const handlePointerEnd = () => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    if (dragMovedRef.current) {
      pauseBriefly(2200);
    }
  };

  // Compute responsive ellipse radii so the 3D circle fills desktop cleanly and fits mobile tightly
  const isCompact = stageWidth < 640;
  const cardHalf = isCompact ? 38 : 48;
  const rx = Math.max(106, Math.min(440, stageWidth / 2 - cardHalf - 10));
  const ry = isCompact ? 30 : 36;
  const rz = isCompact ? 110 : 165;

  const getOrbitStyle = (slotIndex: number) => {
    const theta = orbitAngle + slotIndex * stepAngle;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const depth = (cos + 1) / 2; // 0 = back (higher), 1 = front center (lower)
    const x = sin * rx;
    const y = cos * ry;
    const z = cos * rz;
    const minScale = isCompact ? 0.56 : 0.64;
    const scale = minScale + depth * (isCompact ? 0.48 : 0.44);
    const opacity = (isCompact ? 0.36 : 0.45) + depth * (isCompact ? 0.64 : 0.55);
    const zIndex = Math.round(depth * 100);
    return {
      depth,
      buttonStyle: {
        transform: `translate(-50%, -50%) translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) scale(${scale.toFixed(3)})`,
        opacity: Number(opacity.toFixed(3)),
        zIndex,
        filter: depth < 0.28 ? 'saturate(0.78)' : undefined,
      } as const,
      // On narrow mobile screens fade labels behind the ring so visible captions never collide
      labelOpacity: isCompact
        ? depth < 0.42
          ? 0
          : Math.min(1, (depth - 0.42) / 0.28)
        : depth < 0.16
          ? 0.25
          : Math.min(1, 0.35 + depth * 0.65),
    };
  };

  return (
    <section aria-label="Explore top student cities" className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
          <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
            Explore Top Hubs
          </h2>
          <p
            data-testid="hubs-weather-label"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap"
          >
            {weatherScene.mood === 'sunrise' && (
              <Sunrise className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            )}
            {weatherScene.mood === 'sunset' && (
              <Sunset className="w-3.5 h-3.5 text-orange-600 shrink-0" aria-hidden="true" />
            )}
            {weatherScene.mood === 'cloudy' && (
              <Cloud className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            )}
            <span>{weatherScene.monthName}</span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span>{weatherScene.headline}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetAllFilters}
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset all filters
            </button>
          )}

          {/* Month-wise Weather Sky Switcher */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              aria-label="Previous month weather background"
              onClick={() => setSelectedMonth((prev) => stepMonthIndex(prev, -1))}
              className="w-7 h-7 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <select
              aria-label="Select month weather background"
              data-testid="hubs-weather-month-select"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="h-7 bg-transparent px-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700 cursor-pointer"
            >
              {MONTHLY_WEATHER_SCENES.map((scene) => (
                <option key={scene.monthIndex} value={scene.monthIndex}>
                  {scene.shortName} · {scene.moodLabel}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Next month weather background"
              onClick={() => setSelectedMonth((prev) => stepMonthIndex(prev, 1))}
              className="w-7 h-7 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Rotate hubs left"
              onClick={() => stepOrbit(1)}
              className="w-7 h-7 inline-flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-blue-300 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Rotate hubs right"
              onClick={() => stepOrbit(-1)}
              className="w-7 h-7 inline-flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-blue-300 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive 3D Circular Orbit Carousel with Month-Wise Weather Sky Backdrop */}
      <div
        ref={stageRef}
        data-testid="hubs-3d-circle"
        data-weather-month={weatherScene.monthName}
        data-weather-mood={weatherScene.mood}
        onMouseEnter={() => {
          isPausedRef.current = true;
        }}
        onMouseLeave={() => {
          isDraggingRef.current = false;
          isPausedRef.current = false;
        }}
        onFocusCapture={() => {
          isPausedRef.current = true;
        }}
        onBlurCapture={() => {
          isPausedRef.current = false;
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{
          perspective: '980px',
          transformStyle: 'preserve-3d',
          background: `linear-gradient(180deg, ${weatherScene.skyTop} 0%, ${weatherScene.skyMid} 44%, ${weatherScene.skyHorizon} 78%, ${weatherScene.skyBottom} 100%)`,
        }}
        className={`relative h-[228px] sm:h-[252px] w-full overflow-hidden rounded-2xl border select-none touch-pan-y cursor-grab active:cursor-grabbing transition-[background] duration-500 ${
          weatherScene.isDarkSky
            ? 'border-slate-700/60 shadow-[0_14px_34px_-22px_rgba(15,23,42,0.55)]'
            : 'border-slate-200/90 shadow-[0_14px_34px_-22px_rgba(15,23,42,0.22)]'
        }`}
      >
        {/* Layered SVG Atmospheric Sky Scene (Sunrise / Cloudy / Sunset per month) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1000 240"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 w-full h-full"
        >
          <defs>
            <radialGradient id={`inzo-sun-halo-${selectedMonth}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={weatherScene.sunCore} stopOpacity="0.96" />
              <stop offset="20%" stopColor={weatherScene.sunCore} stopOpacity="0.72" />
              <stop offset="44%" stopColor={weatherScene.sunGlow} stopOpacity="0.46" />
              <stop offset="76%" stopColor={weatherScene.sunGlow} stopOpacity="0.14" />
              <stop offset="100%" stopColor={weatherScene.sunGlow} stopOpacity="0" />
            </radialGradient>
            <radialGradient id={`inzo-sun-disk-${selectedMonth}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
              <stop offset="68%" stopColor={weatherScene.sunCore} stopOpacity="0.9" />
              <stop offset="100%" stopColor={weatherScene.sunGlow} stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`inzo-ray-fade-${selectedMonth}`} x1="50%" y1="100%" x2="50%" y2="0%">
              <stop offset="0%" stopColor={weatherScene.sunGlow} stopOpacity="0.48" />
              <stop offset="55%" stopColor={weatherScene.sunGlow} stopOpacity="0.16" />
              <stop offset="100%" stopColor={weatherScene.sunGlow} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`inzo-horizon-glow-${selectedMonth}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={weatherScene.sunGlow} stopOpacity="0" />
              <stop offset="60%" stopColor={weatherScene.skyHorizon} stopOpacity="0.45" />
              <stop offset="100%" stopColor={weatherScene.skyBottom} stopOpacity="0.72" />
            </linearGradient>
            {weatherScene.clouds.map((cloud) => (
              <linearGradient
                key={`grad-${cloud.id}`}
                id={`inzo-cloud-${cloud.id}`}
                x1="0%"
                y1="0%"
                x2="0%"
                y2="100%"
              >
                <stop offset="0%" stopColor={cloud.highlight} stopOpacity="0.95" />
                <stop offset="52%" stopColor={cloud.fill} stopOpacity="0.94" />
                <stop offset="100%" stopColor={cloud.fill} stopOpacity="0.68" />
              </linearGradient>
            ))}
          </defs>

          {/* Soft atmospheric horizon glow band */}
          <rect
            x="0"
            y="108"
            width="1000"
            height="132"
            fill={`url(#inzo-horizon-glow-${selectedMonth})`}
          />

          {/* Sunrise / Sunset Sun Disk, Halo & Soft Fading Rays */}
          {weatherScene.sunVisible && (
            <g className="inzo-weather-sun-glow">
              {weatherScene.sunRayOpacity > 0 && (
                <g opacity={Math.min(0.65, weatherScene.sunRayOpacity * 1.45)} fill={`url(#inzo-ray-fade-${selectedMonth})`}>
                  <polygon
                    points={`${weatherScene.sunX},${weatherScene.sunY} ${weatherScene.sunX - 240},0 ${weatherScene.sunX - 110},0`}
                  />
                  <polygon
                    points={`${weatherScene.sunX},${weatherScene.sunY} ${weatherScene.sunX - 45},0 ${weatherScene.sunX + 55},0`}
                  />
                  <polygon
                    points={`${weatherScene.sunX},${weatherScene.sunY} ${weatherScene.sunX + 125},0 ${weatherScene.sunX + 255},0`}
                  />
                </g>
              )}
              <circle
                cx={weatherScene.sunX}
                cy={weatherScene.sunY}
                r={weatherScene.sunRadius * 4.8}
                fill={`url(#inzo-sun-halo-${selectedMonth})`}
              />
              <circle
                cx={weatherScene.sunX}
                cy={weatherScene.sunY}
                r={weatherScene.sunRadius * 1.18}
                fill={`url(#inzo-sun-disk-${selectedMonth})`}
                opacity={weatherScene.mood === 'cloudy' ? 0.56 : 0.94}
              />
            </g>
          )}

          {/* Soft Volumetric Drifting Clouds */}
          {weatherScene.clouds.map((cloud) => (
            <g
              key={cloud.id}
              className={getCloudAnimClass(cloud.speedClass)}
              opacity={cloud.opacity}
            >
              <g transform={`translate(${cloud.x} ${cloud.y}) scale(${cloud.scale})`}>
                <ellipse cx="0" cy="14" rx="68" ry="15" fill={`url(#inzo-cloud-${cloud.id})`} />
                <ellipse cx="-32" cy="6" rx="28" ry="18" fill={`url(#inzo-cloud-${cloud.id})`} />
                <ellipse cx="-4" cy="-5" rx="30" ry="23" fill={`url(#inzo-cloud-${cloud.id})`} />
                <ellipse cx="26" cy="4" rx="26" ry="18" fill={`url(#inzo-cloud-${cloud.id})`} />
                <ellipse cx="48" cy="11" rx="20" ry="12" fill={`url(#inzo-cloud-${cloud.id})`} />
              </g>
            </g>
          ))}

          {/* Subtle Diagonal Monsoon Rain Streaks */}
          {weatherScene.hasRain && (
            <g
              className="inzo-weather-rain"
              stroke={weatherScene.rainColor}
              strokeWidth="1.25"
              strokeLinecap="round"
            >
              {[45, 115, 190, 260, 335, 410, 485, 560, 640, 715, 795, 870, 945].map((rxPos, i) => {
                const startY = (i * 37) % 120;
                return (
                  <g key={rxPos}>
                    <line x1={rxPos} y1={startY} x2={rxPos - 14} y2={startY + 46} />
                    <line x1={rxPos + 28} y1={startY + 72} x2={rxPos + 14} y2={startY + 114} />
                  </g>
                );
              })}
            </g>
          )}

          {/* Distant Layered Skyline Hills */}
          <path
            d="M0 198 Q120 176 250 188 T540 174 T810 188 T1000 176 L1000 240 L0 240 Z"
            fill={weatherScene.ridgeBack}
          />
          <path
            d="M0 212 Q180 196 360 206 T720 198 T1000 208 L1000 240 L0 240 Z"
            fill={weatherScene.ridgeFront}
          />

          {/* Soft Morning / Monsoon Mist Veil */}
          {weatherScene.hasMist && (
            <g className="inzo-weather-mist">
              <ellipse cx="230" cy="202" rx="280" ry="26" fill={weatherScene.mistColor} />
              <ellipse cx="770" cy="198" rx="310" ry="24" fill={weatherScene.mistColor} />
            </g>
          )}
        </svg>

        {/* Bottom Contrast Scrim so rotating hub labels stay crisp against every sky */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: weatherScene.scrimGradient }}
        />
        {(() => {
          const allIndiaOrbit = getOrbitStyle(0);
          return (
            <button
              type="button"
              onClick={() => {
                if (dragMovedRef.current) return;
                rotateToSlot(0);
                pauseBriefly(2600);
                onSelectAllIndia();
              }}
              aria-pressed={isAllIndiaActive}
              style={allIndiaOrbit.buttonStyle}
              className="group absolute left-1/2 top-[44%] flex flex-col items-center gap-1.5 w-[78px] sm:w-[94px] text-center focus-visible:outline-none will-change-transform cursor-pointer"
            >
              <span
                className={`relative flex items-center justify-center w-[60px] h-[60px] sm:w-[74px] sm:h-[74px] rounded-full bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 text-orange-300 transition-transform duration-200 group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-blue-700 group-focus-visible:ring-offset-2 ${
                  isAllIndiaActive
                    ? 'ring-[2.5px] ring-blue-700 ring-offset-2 shadow-[0_14px_26px_-10px_rgba(194,65,12,0.55)]'
                    : 'ring-1 ring-slate-300 group-hover:ring-blue-400 shadow-[0_10px_22px_-12px_rgba(15,23,42,0.45)]'
                }`}
              >
                <Compass className="w-6 h-6 transition-transform duration-200 group-hover:rotate-12" />
                {isAllIndiaActive && (
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-blue-700 text-white flex items-center justify-center ring-2 ring-white shadow-xs"
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                )}
              </span>
              <span
                className="w-full rounded-md px-1 py-0.5 transition-opacity duration-150"
                style={{
                  opacity: Number(allIndiaOrbit.labelOpacity.toFixed(2)),
                  textShadow: `0 1px 6px ${weatherScene.labelHaloColor}`,
                }}
              >
                <span
                  className={`block text-xs leading-tight whitespace-nowrap truncate ${
                    isAllIndiaActive
                      ? `font-extrabold ${weatherScene.labelActiveClass}`
                      : `font-bold ${weatherScene.labelTextClass}`
                  }`}
                >
                  All India
                </span>
                <span
                  className={`block text-[10px] font-semibold tabular-nums mt-0.5 whitespace-nowrap ${weatherScene.labelSubtextClass}`}
                >
                  {totalHostels} stays
                </span>
              </span>
            </button>
          );
        })()}

        {featuredCards.map((card, idx) => {
          const isActive =
            selectedCity.trim().toLowerCase() === card.city.trim().toLowerCase();
          const slotIndex = idx + 1;
          const orbit = getOrbitStyle(slotIndex);
          return (
            <button
              key={card.city}
              type="button"
              onClick={() => {
                if (dragMovedRef.current) return;
                rotateToSlot(slotIndex);
                pauseBriefly(2600);
                onSelectCity(isActive ? 'All Cities' : card.city, isActive ? undefined : card.state);
              }}
              aria-pressed={isActive}
              title={`${card.city}, ${card.state} · ${card.landmark}`}
              aria-label={`Show hostels in ${card.city}, ${card.state} — ${card.landmark} (${card.count} ${card.count === 1 ? 'stay' : 'stays'})`}
              style={orbit.buttonStyle}
              className="group absolute left-1/2 top-[44%] flex flex-col items-center gap-1.5 w-[78px] sm:w-[94px] text-center focus-visible:outline-none will-change-transform cursor-pointer"
            >
              <span
                className={`relative block w-[60px] h-[60px] sm:w-[74px] sm:h-[74px] rounded-full bg-gradient-to-br ${card.fallbackGradient} transition-transform duration-200 group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-blue-700 group-focus-visible:ring-offset-2 ${
                  isActive
                    ? 'ring-[2.5px] ring-blue-700 ring-offset-2 shadow-[0_14px_26px_-10px_rgba(194,65,12,0.58)]'
                    : 'ring-2 ring-white group-hover:ring-blue-400 shadow-[0_12px_24px_-12px_rgba(15,23,42,0.45)]'
                }`}
              >
                <span className="block w-full h-full rounded-full overflow-hidden">
                  <img
                    src={card.image}
                    alt={card.alt}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    loading="eager"
                    className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-110"
                  />
                </span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-blue-700 text-white flex items-center justify-center ring-2 ring-white shadow-xs"
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                )}
              </span>

              <span
                className="w-full rounded-md px-1 py-0.5 transition-opacity duration-150"
                style={{
                  opacity: Number(orbit.labelOpacity.toFixed(2)),
                  textShadow: `0 1px 6px ${weatherScene.labelHaloColor}`,
                }}
              >
                <span
                  className={`block text-xs leading-tight whitespace-nowrap truncate ${
                    isActive
                      ? `font-extrabold ${weatherScene.labelActiveClass}`
                      : `font-bold ${weatherScene.labelTextClass} ${
                          weatherScene.isDarkSky
                            ? 'group-hover:text-amber-200'
                            : 'group-hover:text-blue-800'
                        }`
                  }`}
                >
                  {card.city}
                </span>
                <span
                  className={`block text-[10px] font-semibold tabular-nums mt-0.5 whitespace-nowrap truncate ${weatherScene.labelSubtextClass}`}
                >
                  {card.state} · {card.count}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Compact Secondary Hubs Row */}
      {secondaryHubs.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible">
          <span className="text-xs font-semibold text-slate-500 mr-0.5 whitespace-nowrap shrink-0">
            More hubs:
          </span>
          {secondaryHubs.map((entry) => {
            const isActive =
              selectedCity.trim().toLowerCase() === entry.city.trim().toLowerCase();
            const landmark = HUB_LANDMARK_LABELS[entry.city.trim().toLowerCase()];
            return (
              <button
                key={entry.city}
                type="button"
                title={
                  landmark
                    ? `${entry.city}, ${entry.state} · ${landmark}`
                    : `${entry.city}, ${entry.state}`
                }
                onClick={() =>
                  onSelectCity(
                    isActive ? 'All Cities' : entry.city,
                    isActive ? undefined : entry.state
                  )
                }
                aria-pressed={isActive}
                className={`px-2 py-1 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-400 hover:text-slate-900'
                }`}
              >
                {entry.city}
                <span
                  className={`ml-1 font-mono tabular-nums ${
                    isActive ? 'text-orange-100' : 'text-slate-400'
                  }`}
                >
                  {entry.count}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
