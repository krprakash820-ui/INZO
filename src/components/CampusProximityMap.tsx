import { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Footprints,
  GraduationCap,
  Grid2x2,
  Layers,
  Map as MapIcon,
  MapPin,
  Navigation,
  RotateCcw,
  Star,
} from 'lucide-react';
import {
  INDIA_CAMPUSES,
  computeExactDistanceKm,
  estimateAutoMinutes,
  estimateWalkMinutes,
  formatDistanceLabel,
  getHostelMapCoords,
  getNearbyCampusesForHostel,
  type CampusLandmark,
} from '../data/campuses';
import { formatINR } from '../data/hostels';
import { getStateMeta, resolveIndianPlaceCoords } from '../data/indiaDistricts';
import type { HostelListing } from '../types/campus';
import {
  IndiaDistrictForStateSelect,
  IndiaStateSelect,
} from './IndiaCitySelect';

export interface HostelWithLiveMeta {
  hostel: HostelListing;
  liveRating: number;
  liveReviewCount: number;
  distanceFromUserKm: number | null;
}

interface CampusProximityMapProps {
  hostels: HostelWithLiveMeta[];
  allHostelsCount: number;
  selectedState: string;
  selectedCity: string;
  availableCities: string[];
  onChangeState: (state: string) => void;
  onChangeCity: (city: string) => void;
  onSelectHostel: (hostel: HostelListing) => void;
}

type RadiusFilter = 'all' | 1 | 2.5 | 5;
type ExplorerMode = 'split' | 'matrix';
type MapTypeChoice = 'roadmap' | 'hybrid';

interface RankedHostelItem extends HostelWithLiveMeta {
  coords: { lat: number; lng: number };
  exactDistanceKm: number;
  walkMinutes: number;
  autoMinutes: number;
  targetCampus: CampusLandmark | null;
  cityCampusDistances: ReturnType<typeof getNearbyCampusesForHostel>;
}

const INDIA_CENTER = { lat: 21.7679, lng: 78.8718 };
const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function formatCompactINR(amount: number): string {
  if (amount >= 1000) {
    const k = amount / 1000;
    return `₹${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `₹${amount}`;
}

interface ProximityMapContentProps {
  visibleCampuses: CampusLandmark[];
  rankedHostels: RankedHostelItem[];
  activeCampus: CampusLandmark | null;
  focusedEntry: RankedHostelItem | null;
  selectedState: string;
  selectedCity: string;
  boundsKey: string;
  panRequest: { lat: number; lng: number; seq: number } | null;
  onSelectCampus: (campus: CampusLandmark) => void;
  onFocusHostelMarker: (hostelId: string) => void;
  onInspectHostel: (hostel: HostelListing) => void;
}

function ProximityMapContent({
  visibleCampuses,
  rankedHostels,
  activeCampus,
  focusedEntry,
  selectedState,
  selectedCity,
  boundsKey,
  panRequest,
  onSelectCampus,
  onFocusHostelMarker,
  onInspectHostel,
}: ProximityMapContentProps) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const apiStatus = useApiLoadingStatus();

  const overlaysRef = useRef<Array<google.maps.Circle | google.maps.Polyline>>([]);
  const quotaSignaledRef = useRef(false);
  const lastBoundsKeyRef = useRef<string>('');
  const lastPanSeqRef = useRef<number>(0);

  const [openInfoWindow, setOpenInfoWindow] = useState<
    | { type: 'hostel'; id: string }
    | { type: 'campus'; id: string }
    | null
  >(null);

  // Signal top-level quota/auth banner if Maps JS reports AUTH_FAILURE
  useEffect(() => {
    if (apiStatus === APILoadingStatus.AUTH_FAILURE && !quotaSignaledRef.current) {
      quotaSignaledRef.current = true;
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, [apiStatus]);

  // Keep imperative proximity circles & distance polylines in sync via refs (never useState)
  useEffect(() => {
    if (!map || !mapsLib) return;

    // Clear previous overlays safely
    for (const overlay of overlaysRef.current) {
      overlay.setMap(null);
    }
    overlaysRef.current = [];

    const created: Array<google.maps.Circle | google.maps.Polyline> = [];

    // 1. Walkable (1 km) & Quick Auto (2.5 km) Proximity Rings around activeCampus
    if (activeCampus) {
      const innerRing = new mapsLib.Circle({
        map,
        center: { lat: activeCampus.lat, lng: activeCampus.lng },
        radius: 1000,
        strokeColor: '#047857',
        strokeOpacity: 0.75,
        strokeWeight: 1.5,
        fillColor: '#10b981',
        fillOpacity: 0.08,
        clickable: false,
      });

      const outerRing = new mapsLib.Circle({
        map,
        center: { lat: activeCampus.lat, lng: activeCampus.lng },
        radius: 2500,
        strokeColor: '#1d4ed8',
        strokeOpacity: 0.45,
        strokeWeight: 1.25,
        fillColor: '#3b82f6',
        fillOpacity: 0.03,
        clickable: false,
      });

      created.push(innerRing, outerRing);

      // 2. Distance connector lines from activeCampus to city hostels
      for (const item of rankedHostels) {
        const sameCity =
          item.hostel.city.toLowerCase() === activeCampus.city.toLowerCase();
        if (!sameCity && item.exactDistanceKm > 25) continue;

        const isFocused = focusedEntry?.hostel.id === item.hostel.id;
        const line = new mapsLib.Polyline({
          map,
          path: [
            { lat: activeCampus.lat, lng: activeCampus.lng },
            { lat: item.coords.lat, lng: item.coords.lng },
          ],
          geodesic: true,
          clickable: false,
          strokeColor: isFocused ? '#1d4ed8' : '#64748b',
          strokeOpacity: isFocused ? 0.92 : 0,
          strokeWeight: isFocused ? 3 : 2,
          icons: isFocused
            ? undefined
            : [
                {
                  icon: {
                    path: 'M 0,-1 0,1',
                    strokeOpacity: 0.55,
                    strokeColor: '#64748b',
                    scale: 2,
                  },
                  offset: '0',
                  repeat: '10px',
                },
              ],
        });
        created.push(line);
      }
    } else if (focusedEntry && focusedEntry.targetCampus) {
      const tc = focusedEntry.targetCampus;
      const line = new mapsLib.Polyline({
        map,
        path: [
          { lat: tc.lat, lng: tc.lng },
          { lat: focusedEntry.coords.lat, lng: focusedEntry.coords.lng },
        ],
        geodesic: true,
        clickable: false,
        strokeColor: '#1d4ed8',
        strokeOpacity: 0.9,
        strokeWeight: 3,
      });
      created.push(line);
    }

    overlaysRef.current = created;

    return () => {
      for (const overlay of overlaysRef.current) {
        overlay.setMap(null);
      }
      overlaysRef.current = [];
    };
  }, [map, mapsLib, activeCampus, rankedHostels, focusedEntry]);

  // Fit map bounds cleanly whenever city, campus, or filtered hostel set changes
  useEffect(() => {
    if (!map || !boundsKey || boundsKey === lastBoundsKeyRef.current) return;
    lastBoundsKeyRef.current = boundsKey;

    const points: Array<{ lat: number; lng: number }> = [];
    if (activeCampus) {
      points.push({ lat: activeCampus.lat, lng: activeCampus.lng });
    }
    if (selectedCity !== 'All Cities' || selectedState !== 'All States') {
      for (const campus of visibleCampuses) {
        points.push({ lat: campus.lat, lng: campus.lng });
      }
    }
    for (const item of rankedHostels) {
      points.push(item.coords);
    }

    if (points.length === 0) {
      if (selectedCity !== 'All Cities') {
        map.setCenter(resolveIndianPlaceCoords(selectedCity, selectedState));
        map.setZoom(11);
      } else if (selectedState !== 'All States') {
        const stateMeta = getStateMeta(selectedState);
        if (stateMeta) {
          map.setCenter({ lat: stateMeta.lat, lng: stateMeta.lng });
          map.setZoom(7);
        } else {
          map.setCenter(INDIA_CENTER);
          map.setZoom(5);
        }
      } else {
        map.setCenter(INDIA_CENTER);
        map.setZoom(5);
      }
      return;
    }

    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(14);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    for (const pt of points) {
      bounds.extend(pt);
    }
    map.fitBounds(bounds, 56);

    // Clamp overly tight zoom for single-street clusters
    const maxAllowedZoom = selectedCity === 'All Cities' && selectedState === 'All States' ? 12 : 15;
    const listener = google.maps.event.addListenerOnce(map, 'idle', () => {
      const currentZoom = map.getZoom();
      if (typeof currentZoom === 'number' && currentZoom > maxAllowedZoom) {
        map.setZoom(maxAllowedZoom);
      }
    });

    return () => {
      google.maps.event.removeListener(listener);
    };
  }, [map, boundsKey, activeCampus, visibleCampuses, rankedHostels, selectedState, selectedCity]);

  // Smooth pan when a hostel card is clicked in the sidebar
  useEffect(() => {
    if (!map || !panRequest || panRequest.seq === lastPanSeqRef.current) return;
    lastPanSeqRef.current = panRequest.seq;

    map.panTo({ lat: panRequest.lat, lng: panRequest.lng });
    const currentZoom = map.getZoom() ?? 5;
    if (currentZoom < 14) {
      map.setZoom(14);
    }
  }, [map, panRequest]);

  // Midpoint badge for the active campus -> focused hostel vector
  const distanceBadge = useMemo(() => {
    if (!focusedEntry) return null;
    const target = activeCampus ?? focusedEntry.targetCampus;
    if (!target) return null;

    const sameCity =
      target.city.toLowerCase() === focusedEntry.hostel.city.toLowerCase();
    if (!sameCity && focusedEntry.exactDistanceKm > 25) return null;

    return {
      position: {
        lat: (target.lat + focusedEntry.coords.lat) / 2,
        lng: (target.lng + focusedEntry.coords.lng) / 2,
      },
      label: activeCampus
        ? `${formatDistanceLabel(focusedEntry.exactDistanceKm)} · ${focusedEntry.walkMinutes} min walk`
        : `${formatDistanceLabel(focusedEntry.exactDistanceKm)} to ${target.shortName}`,
    };
  }, [activeCampus, focusedEntry]);

  const activeHostelPopup = useMemo(() => {
    if (openInfoWindow?.type !== 'hostel') return null;
    return rankedHostels.find((r) => r.hostel.id === openInfoWindow.id) ?? null;
  }, [openInfoWindow, rankedHostels]);

  const activeCampusPopup = useMemo(() => {
    if (openInfoWindow?.type !== 'campus') return null;
    return visibleCampuses.find((c) => c.id === openInfoWindow.id) ?? null;
  }, [openInfoWindow, visibleCampuses]);

  return (
    <>
      {/* Midpoint Exact Distance Tag */}
      {distanceBadge && (
        <AdvancedMarker
          position={distanceBadge.position}
          zIndex={1100}
          title={distanceBadge.label}
        >
          <div className="campusnest-distance-tooltip pointer-events-none select-none">
            {distanceBadge.label}
          </div>
        </AdvancedMarker>
      )}

      {/* Campus / University Advanced Markers */}
      {visibleCampuses.map((campus) => {
        const isSelectedCampus = activeCampus?.id === campus.id;
        return (
          <AdvancedMarker
            key={`campus-${campus.id}`}
            position={{ lat: campus.lat, lng: campus.lng }}
            zIndex={isSelectedCampus ? 900 : 400}
            title={campus.name}
            onClick={() => {
              onSelectCampus(campus);
              setOpenInfoWindow({ type: 'campus', id: campus.id });
            }}
          >
            <div
              className={`campusnest-campus-pin cursor-pointer ${
                isSelectedCampus ? 'is-selected' : ''
              }`}
            >
              <span className="pin-dot" />
              <span>{campus.shortName}</span>
            </div>
          </AdvancedMarker>
        );
      })}

      {/* Hostel Rent Advanced Markers */}
      {rankedHostels.map((item) => {
        const isFocused = focusedEntry?.hostel.id === item.hostel.id;

        return (
          <AdvancedMarker
            key={`hostel-${item.hostel.id}`}
            position={item.coords}
            zIndex={isFocused ? 1000 : 600}
            title={`${item.hostel.name} — ${formatINR(item.hostel.startingPrice)}/mo`}
            onClick={() => {
              onFocusHostelMarker(item.hostel.id);
              setOpenInfoWindow({ type: 'hostel', id: item.hostel.id });
            }}
          >
            <div
              className={`campusnest-hostel-pin cursor-pointer ${
                isFocused ? 'is-focused' : ''
              }`}
            >
              {formatCompactINR(item.hostel.startingPrice)}
            </div>
          </AdvancedMarker>
        );
      })}

      {/* Campus InfoWindow */}
      {activeCampusPopup && (
        <InfoWindow
          position={{ lat: activeCampusPopup.lat, lng: activeCampusPopup.lng }}
          pixelOffset={[0, -24]}
          onCloseClick={() => setOpenInfoWindow(null)}
        >
          <div className="campusnest-popup p-0.5">
            <div className="popup-kicker">
              {activeCampusPopup.category} · {activeCampusPopup.city}
            </div>
            <div className="popup-title">{activeCampusPopup.name}</div>
            <div className="popup-meta">
              Showing exact distances &amp; 1 km / 2.5 km rings from this campus.
            </div>
          </div>
        </InfoWindow>
      )}

      {/* Hostel InfoWindow */}
      {activeHostelPopup && (
        <InfoWindow
          position={activeHostelPopup.coords}
          pixelOffset={[0, -24]}
          onCloseClick={() => setOpenInfoWindow(null)}
        >
          <div className="campusnest-popup p-0.5">
            <div className="popup-kicker">
              {activeHostelPopup.hostel.area}, {activeHostelPopup.hostel.city}
            </div>
            <div className="popup-title">{activeHostelPopup.hostel.name}</div>
            <div className="popup-metric">
              {formatDistanceLabel(activeHostelPopup.exactDistanceKm)} from{' '}
              {activeHostelPopup.targetCampus
                ? activeHostelPopup.targetCampus.shortName
                : activeHostelPopup.hostel.nearbyCampus}{' '}
              · {activeHostelPopup.walkMinutes} min walk
            </div>
            <div className="popup-footer">
              <span className="popup-price">
                {formatINR(activeHostelPopup.hostel.startingPrice)}/mo
              </span>
              <span className="popup-rating">
                ★ {activeHostelPopup.liveRating.toFixed(1)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onInspectHostel(activeHostelPopup.hostel)}
              className="mt-2.5 w-full px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
            >
              View Rooms &amp; Book
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function MapStatusOverlay({ hasApiKey }: { hasApiKey: boolean }) {
  const status = useApiLoadingStatus();

  if (!hasApiKey) {
    return (
      <div className="absolute inset-0 z-10 bg-slate-50 flex items-center justify-center p-6 text-center">
        <div className="max-w-sm space-y-2">
          <AlertTriangle className="w-6 h-6 text-amber-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">
            Google Maps API key not configured
          </p>
          <p className="text-xs text-slate-600">
            Connect <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> to render the live
            Google Map. You can still browse exact campus distances in the sidebar and Distance Grid.
          </p>
        </div>
      </div>
    );
  }

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="absolute inset-0 z-10 bg-slate-50/95 flex items-center justify-center p-6 text-center">
        <div className="max-w-sm space-y-2">
          <AlertTriangle className="w-6 h-6 text-amber-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">
            Google Maps could not load
          </p>
          <p className="text-xs text-slate-600">
            Check your Maps JavaScript API quota or key restrictions. Exact Haversine distances
            remain available in the Nearest Hostels list and Distance Grid.
          </p>
        </div>
      </div>
    );
  }

  return null;
}

export function CampusProximityMap({
  hostels,
  selectedState,
  selectedCity,
  availableCities,
  onChangeState,
  onChangeCity,
  onSelectHostel,
}: CampusProximityMapProps) {
  const [selectedCampusId, setSelectedCampusId] = useState<string>('');
  const [focusedHostelId, setFocusedHostelId] = useState<string | null>(null);
  const [radiusFilter, setRadiusFilter] = useState<RadiusFilter>('all');
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>('split');
  const [mapType, setMapType] = useState<MapTypeChoice>('roadmap');
  const [panRequest, setPanRequest] = useState<{ lat: number; lng: number; seq: number } | null>(
    null
  );

  // Campuses matching the active city or state (or all India if neither selected)
  const visibleCampuses = useMemo(() => {
    if (selectedCity !== 'All Cities') {
      return INDIA_CAMPUSES.filter(
        (c) => c.city.toLowerCase() === selectedCity.toLowerCase()
      );
    }
    if (selectedState !== 'All States') {
      return INDIA_CAMPUSES.filter(
        (c) => c.state.toLowerCase() === selectedState.toLowerCase()
      );
    }
    const citiesInHostels = new Set(hostels.map((h) => h.hostel.city.toLowerCase()));
    if (citiesInHostels.size === 0) return INDIA_CAMPUSES;
    return INDIA_CAMPUSES.filter((c) => citiesInHostels.has(c.city.toLowerCase()));
  }, [selectedState, selectedCity, hostels]);

  // Auto-align selectedCampusId when city/state changes
  useEffect(() => {
    if (selectedCity === 'All Cities' && selectedState === 'All States') {
      if (selectedCampusId && !visibleCampuses.some((c) => c.id === selectedCampusId)) {
        setSelectedCampusId('');
      }
      return;
    }
    if (!visibleCampuses.some((c) => c.id === selectedCampusId)) {
      setSelectedCampusId(visibleCampuses[0]?.id ?? '');
    }
  }, [selectedState, selectedCity, visibleCampuses, selectedCampusId]);

  const activeCampus: CampusLandmark | null = useMemo(() => {
    if (!selectedCampusId) return null;
    return INDIA_CAMPUSES.find((c) => c.id === selectedCampusId) ?? null;
  }, [selectedCampusId]);

  // Enrich each hostel with exact distance to activeCampus (or its nearest campus)
  const rankedHostels: RankedHostelItem[] = useMemo(() => {
    const items = hostels.map((entry) => {
      const coords = getHostelMapCoords(entry.hostel);
      const cityCampusDistances = getNearbyCampusesForHostel(entry.hostel);
      const nearestCityCampus = cityCampusDistances[0] ?? null;

      let targetCampus: CampusLandmark | null = activeCampus;
      let exactDistanceKm = entry.hostel.distanceToCampusKm;

      if (activeCampus) {
        const rawKm = computeExactDistanceKm(
          coords.lat,
          coords.lng,
          activeCampus.lat,
          activeCampus.lng
        );
        const sameCity =
          activeCampus.city.toLowerCase() === entry.hostel.city.toLowerCase();
        exactDistanceKm =
          sameCity && rawKm < 0.08 ? entry.hostel.distanceToCampusKm : rawKm;
      } else if (nearestCityCampus) {
        targetCampus = nearestCityCampus.campus;
        exactDistanceKm = nearestCityCampus.distanceKm;
      }

      return {
        ...entry,
        coords,
        exactDistanceKm,
        walkMinutes: estimateWalkMinutes(exactDistanceKm),
        autoMinutes: estimateAutoMinutes(exactDistanceKm),
        targetCampus,
        cityCampusDistances,
      };
    });

    const filteredByRadius =
      radiusFilter === 'all'
        ? items
        : items.filter((item) => item.exactDistanceKm <= radiusFilter);

    return filteredByRadius.sort((a, b) => a.exactDistanceKm - b.exactDistanceKm);
  }, [hostels, activeCampus, radiusFilter]);

  // Keep focusedHostelId valid
  const focusedEntry = useMemo(() => {
    if (rankedHostels.length === 0) return null;
    if (focusedHostelId) {
      const found = rankedHostels.find((r) => r.hostel.id === focusedHostelId);
      if (found) return found;
    }
    return rankedHostels[0];
  }, [rankedHostels, focusedHostelId]);

  // Stable signature so map auto-fits only when filter/city/campus context changes
  const boundsKey = useMemo(() => {
    const hostelSig = rankedHostels.map((r) => r.hostel.id).join(',');
    return `${selectedState}|${selectedCity}|${activeCampus?.id ?? ''}|${String(radiusFilter)}|${hostelSig}`;
  }, [selectedState, selectedCity, activeCampus?.id, radiusFilter, rankedHostels]);

  const handleFocusHostel = (hostelId: string, coords: { lat: number; lng: number }) => {
    setFocusedHostelId(hostelId);
    setPanRequest((prev) => ({
      lat: coords.lat,
      lng: coords.lng,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleSelectCampusFromMap = (campus: CampusLandmark) => {
    setSelectedCampusId(campus.id);
    if (selectedCity === 'All Cities') {
      onChangeCity(campus.city);
    }
  };

  const handleResetView = () => {
    setRadiusFilter('all');
    setSelectedCampusId('');
    setFocusedHostelId(null);
    onChangeState('All States');
    onChangeCity('All Cities');
  };

  // Campuses for the Tailwind Matrix Grid (city-scoped when a city is selected, else focused hostel's city)
  const matrixCity =
    selectedCity !== 'All Cities'
      ? selectedCity
      : activeCampus?.city ?? focusedEntry?.hostel.city ?? 'Bengaluru';

  const matrixCampuses = useMemo(
    () =>
      INDIA_CAMPUSES.filter(
        (c) => c.city.toLowerCase() === matrixCity.toLowerCase()
      ),
    [matrixCity]
  );

  const matrixHostels = useMemo(
    () =>
      rankedHostels.filter(
        (h) => h.hostel.city.toLowerCase() === matrixCity.toLowerCase()
      ),
    [rankedHostels, matrixCity]
  );

  const hasApiKey = GOOGLE_MAPS_API_KEY.length > 0;

  return (
    <div className="space-y-6">
      {/* Proximity Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-700">
              Google Maps Campus Proximity Explorer · Exact Haversine Distances
            </p>
            <h3 className="font-display text-lg font-bold text-slate-900">
              {activeCampus
                ? `Hostels near ${activeCampus.name}`
                : selectedCity !== 'All Cities'
                ? `${selectedCity} Campus & Hostel Proximity Map`
                : selectedState !== 'All States'
                ? `${selectedState} Campus & Hostel Proximity Map`
                : 'All-India Campus & Hostel Proximity Map'}
            </h3>
          </div>

          {/* Explorer Sub-View & Map Layer Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            {explorerMode === 'split' && (
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setMapType('roadmap')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    mapType === 'roadmap'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Street
                </button>
                <button
                  type="button"
                  onClick={() => setMapType('hybrid')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    mapType === 'hybrid'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  Satellite
                </button>
              </div>
            )}

            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setExplorerMode('split')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  explorerMode === 'split'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                Google Map
              </button>
              <button
                type="button"
                onClick={() => setExplorerMode('matrix')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  explorerMode === 'matrix'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                Distance Grid
              </button>
            </div>

            {(selectedState !== 'All States' ||
              selectedCity !== 'All Cities' ||
              selectedCampusId ||
              radiusFilter !== 'all') && (
              <button
                type="button"
                onClick={handleResetView}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                All India
              </button>
            )}
          </div>
        </div>

        {/* State, District, Target Campus, and Radius Filters */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-slate-100">
          <div className="md:col-span-3">
            <label
              htmlFor="proximity-state-select"
              className="block text-[11px] font-semibold text-slate-500 mb-1"
            >
              1. State / UT
            </label>
            <IndiaStateSelect
              id="proximity-state-select"
              ariaLabel="Filter map by Indian State or Union Territory"
              value={selectedState}
              onChange={(nextState) => {
                onChangeState(nextState);
                setFocusedHostelId(null);
              }}
              className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="proximity-city-select"
              className="block text-[11px] font-semibold text-slate-500 mb-1"
            >
              2. District / City
            </label>
            <IndiaDistrictForStateSelect
              id="proximity-city-select"
              ariaLabel="Filter map by Indian district or city"
              selectedState={selectedState}
              value={selectedCity}
              onChange={(nextCity) => {
                onChangeCity(nextCity);
                setFocusedHostelId(null);
              }}
              featuredCities={availableCities}
              className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="proximity-campus-select"
              className="block text-[11px] font-semibold text-slate-500 mb-1"
            >
              3. University / College
            </label>
            <select
              id="proximity-campus-select"
              value={selectedCampusId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedCampusId(nextId);
                if (nextId) {
                  const found = INDIA_CAMPUSES.find((c) => c.id === nextId);
                  if (found && selectedCity === 'All Cities') {
                    onChangeCity(found.city);
                  }
                }
              }}
              className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="">
                {selectedCity !== 'All Cities'
                  ? `All ${visibleCampuses.length} campuses in ${selectedCity}`
                  : selectedState !== 'All States'
                  ? `All ${visibleCampuses.length} campuses in ${selectedState}`
                  : 'Select a university or college...'}
              </option>
              {visibleCampuses.map((campus) => (
                <option key={campus.id} value={campus.id}>
                  {campus.name} ({campus.city})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <span className="block text-[11px] font-semibold text-slate-500 mb-1">
              Max Distance From Campus
            </span>
            <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { value: 'all', label: 'Any' },
                  { value: 1, label: '≤ 1 km' },
                  { value: 2.5, label: '≤ 2.5 km' },
                  { value: 5, label: '≤ 5 km' },
                ] as const
              ).map((opt) => {
                const active = radiusFilter === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => setRadiusFilter(opt.value)}
                    className={`py-1.5 text-xs font-medium font-mono tabular-nums rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-blue-700 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* MODE 1: INTERACTIVE GOOGLE MAP + SYNCHRONIZED HOSTEL LIST */}
      {explorerMode === 'split' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Google Maps Container */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div
              aria-label="Interactive Google Maps campus proximity view"
              className="w-full h-[460px] lg:h-[540px] relative"
            >
              {hasApiKey ? (
                <APIProvider
                  apiKey={GOOGLE_MAPS_API_KEY}
                  libraries={['marker']}
                  language="en"
                  region="IN"
                >
                  <GoogleMap
                    mapId="DEMO_MAP_ID"
                    internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                    mapTypeId={mapType}
                    gestureHandling="greedy"
                    defaultCenter={INDIA_CENTER}
                    defaultZoom={5}
                    streetViewControl={false}
                    mapTypeControl={false}
                    fullscreenControl={true}
                    style={{ width: '100%', height: '100%' }}
                  >
                    <ProximityMapContent
                      visibleCampuses={visibleCampuses}
                      rankedHostels={rankedHostels}
                      activeCampus={activeCampus}
                      focusedEntry={focusedEntry}
                      selectedState={selectedState}
                      selectedCity={selectedCity}
                      boundsKey={boundsKey}
                      panRequest={panRequest}
                      onSelectCampus={handleSelectCampusFromMap}
                      onFocusHostelMarker={(hostelId) => setFocusedHostelId(hostelId)}
                      onInspectHostel={onSelectHostel}
                    />
                  </GoogleMap>
                  <MapStatusOverlay hasApiKey={hasApiKey} />
                </APIProvider>
              ) : (
                <div className="w-full h-full bg-slate-50 flex items-center justify-center p-6 text-center">
                  <div className="max-w-sm space-y-2">
                    <AlertTriangle className="w-6 h-6 text-amber-600 mx-auto" />
                    <p className="text-sm font-semibold text-slate-900">
                      Google Maps API key not configured
                    </p>
                    <p className="text-xs text-slate-600">
                      Set <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> to render the
                      live Google Map. Exact distances are still available in the sidebar and
                      Distance Grid.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Clean Map Legend Strip */}
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <span className="w-3 h-3 rounded-xs bg-slate-900 inline-block" />
                  University / College ({visibleCampuses.length})
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <span className="w-3 h-3 rounded-xs bg-blue-700 inline-block" />
                  Hostel Rent Pin ({rankedHostels.length})
                </span>
                {activeCampus && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                    <span className="w-3 h-0.5 border-t-2 border-dashed border-emerald-700 inline-block" />
                    1 km walkable zone
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-500">
                Click any campus or rent pin to measure walking &amp; auto times
              </span>
            </div>
          </div>

          {/* Ranked Hostel Proximity Sidebar */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl flex flex-col max-h-[590px] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h4 className="font-display text-sm font-bold text-slate-900">
                  Nearest Hostels ({rankedHostels.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Sorted by exact distance{activeCampus ? ` to ${activeCampus.shortName}` : ''}
                </p>
              </div>
              <Navigation className="w-4 h-4 text-blue-700 shrink-0" />
            </div>

            {rankedHostels.length === 0 ? (
              <div className="p-8 text-center space-y-2 my-auto">
                <p className="text-sm font-semibold text-slate-800">
                  No hostels within this radius
                </p>
                <p className="text-xs text-slate-500">
                  Increase the max distance filter or switch to another city hub.
                </p>
                <button
                  type="button"
                  onClick={() => setRadiusFilter('all')}
                  className="mt-2 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Show All Distances
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
                {rankedHostels.map((item) => {
                  const isFocused = focusedEntry?.hostel.id === item.hostel.id;
                  const targetLabel = item.targetCampus
                    ? item.targetCampus.shortName
                    : item.hostel.nearbyCampus;

                  return (
                    <div
                      key={item.hostel.id}
                      onClick={() => handleFocusHostel(item.hostel.id, item.coords)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleFocusHostel(item.hostel.id, item.coords);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      className={`p-4 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700 ${
                        isFocused ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500 truncate">
                            {item.hostel.city} · {item.hostel.area}
                          </p>
                          <p className="font-display text-sm font-semibold text-slate-900 truncate">
                            {item.hostel.name}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                          <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                          {item.liveRating.toFixed(1)}
                        </span>
                      </div>

                      {/* Exact Distance & Commute Strip */}
                      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            item.exactDistanceKm <= 1
                              ? 'text-emerald-700'
                              : item.exactDistanceKm <= 2.5
                              ? 'text-blue-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {formatDistanceLabel(item.exactDistanceKm)}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-700 truncate max-w-[140px]">
                          {targetLabel}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600 tabular-nums">
                          <Footprints className="w-3 h-3 text-slate-400" />
                          {item.walkMinutes}m walk / {item.autoMinutes}m auto
                        </span>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {formatINR(item.hostel.startingPrice)}
                          <span className="font-sans text-[11px] font-normal text-slate-500">
                            /mo
                          </span>
                        </p>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectHostel(item.hostel);
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
                          >
                            View &amp; Book
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* FOCUSED HOSTEL — ALL NEARBY COLLEGES BREAKDOWN (Shown in Split Map Mode) */}
      {explorerMode === 'split' && focusedEntry && focusedEntry.cityCampusDistances.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs text-slate-500">
                Selected Hostel Distance Breakdown · {focusedEntry.hostel.area},{' '}
                {focusedEntry.hostel.city}
              </p>
              <h4 className="font-display text-base font-bold text-slate-900">
                Exact Distances from {focusedEntry.hostel.name} to Nearby Colleges
              </h4>
            </div>
            <button
              type="button"
              onClick={() => onSelectHostel(focusedEntry.hostel)}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap self-start sm:self-auto"
            >
              Inspect &amp; Book Hostel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {focusedEntry.cityCampusDistances.map(({ campus, distanceKm, walkMinutes, autoMinutes }) => {
              const isSelected = activeCampus?.id === campus.id;
              return (
                <button
                  key={campus.id}
                  type="button"
                  onClick={() => {
                    setSelectedCampusId(campus.id);
                    if (selectedCity === 'All Cities') {
                      onChangeCity(campus.city);
                    }
                  }}
                  className={`text-left p-4 rounded-xl border transition-colors ${
                    isSelected
                      ? 'bg-blue-50/50 border-blue-700'
                      : 'bg-slate-50/60 border-slate-200 hover:bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-500">{campus.category}</p>
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {campus.name}
                      </p>
                    </div>
                    <GraduationCap
                      className={`w-4 h-4 shrink-0 ${
                        isSelected ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-200/70 flex items-baseline justify-between gap-2">
                    <span
                      className={`font-mono text-base font-bold tabular-nums ${
                        distanceKm <= 1
                          ? 'text-emerald-700'
                          : distanceKm <= 2.5
                          ? 'text-blue-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {formatDistanceLabel(distanceKm)}
                    </span>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      {walkMinutes} min walk · {autoMinutes} min auto
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* MODE 2: TAILWIND CAMPUS PROXIMITY DISTANCE MATRIX GRID */}
      {explorerMode === 'matrix' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="font-display text-base font-bold text-slate-900">
                {matrixCity} Hostel-to-Campus Distance Matrix
              </h4>
              <p className="text-xs text-slate-500">
                Exact Haversine distances with estimated walking and auto commute times. Click any
                hostel to inspect rooms or book.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {availableCities
                .filter((c) => c !== 'All Cities')
                .slice(0, 8)
                .map((city) => {
                  const active = matrixCity.toLowerCase() === city.toLowerCase();
                  return (
                    <button
                      key={city}
                      type="button"
                      onClick={() => onChangeCity(city)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {city}
                    </button>
                  );
                })}
            </div>
          </div>

          {matrixHostels.length === 0 || matrixCampuses.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800">
                No hostels match the current filters in {matrixCity}
              </p>
              <p className="text-xs text-slate-500">
                Choose another city hub or widen your distance/price filter above.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="px-5 py-3.5 font-semibold">Hostel &amp; Starting Rent</th>
                    {matrixCampuses.map((campus) => (
                      <th key={campus.id} className="px-4 py-3.5 font-semibold">
                        <div className="flex items-center gap-1.5 text-slate-900">
                          <MapPin className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                          <span>{campus.shortName}</span>
                        </div>
                        <p className="text-[11px] font-normal text-slate-500 mt-0.5">
                          {campus.category}
                        </p>
                      </th>
                    ))}
                    <th className="px-5 py-3.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixHostels.map((entry) => {
                    const distByCampusId: Record<
                      string,
                      (typeof entry.cityCampusDistances)[number]
                    > = {};
                    for (const d of entry.cityCampusDistances) {
                      distByCampusId[d.campus.id] = d;
                    }
                    const minDist = entry.cityCampusDistances[0]?.distanceKm ?? 99;

                    return (
                      <tr key={entry.hostel.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-4">
                          <p className="font-semibold text-slate-900 text-sm">
                            {entry.hostel.name}
                          </p>
                          <p className="text-slate-500 mt-0.5">
                            {entry.hostel.area} ·{' '}
                            <span className="font-mono font-semibold text-slate-800 tabular-nums">
                              {formatINR(entry.hostel.startingPrice)}/mo
                            </span>{' '}
                            · ★ {entry.liveRating.toFixed(1)}
                          </p>
                        </td>
                        {matrixCampuses.map((campus) => {
                          const info = distByCampusId[campus.id];
                          if (!info) {
                            return (
                              <td key={campus.id} className="px-4 py-4 text-slate-400">
                                —
                              </td>
                            );
                          }
                          const isClosest = info.distanceKm === minDist;
                          return (
                            <td key={campus.id} className="px-4 py-4">
                              <p
                                className={`font-mono text-sm font-bold tabular-nums ${
                                  info.distanceKm <= 1
                                    ? 'text-emerald-700'
                                    : isClosest
                                    ? 'text-blue-700'
                                    : 'text-slate-800'
                                }`}
                              >
                                {formatDistanceLabel(info.distanceKm)}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500 tabular-nums mt-0.5">
                                {info.walkMinutes}m walk · {info.autoMinutes}m auto
                              </p>
                            </td>
                          );
                        })}
                        <td className="px-5 py-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectHostel(entry.hostel)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                          >
                            View &amp; Book
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
