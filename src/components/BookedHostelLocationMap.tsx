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
  Check,
  Copy,
  ExternalLink,
  Footprints,
  GraduationCap,
  Layers,
  MapPin,
  Navigation,
  UserCheck,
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
import type { HostelBooking, HostelListing } from '../types/campus';

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

const FALLBACK_CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  'delhi ncr': { lat: 28.6863, lng: 77.209 },
  kota: { lat: 25.2138, lng: 75.8648 },
  jaipur: { lat: 26.8639, lng: 75.8108 },
  chandigarh: { lat: 30.7574, lng: 76.7685 },
  lucknow: { lat: 26.8606, lng: 81.0022 },
  dehradun: { lat: 30.3398, lng: 77.9617 },
  bengaluru: { lat: 12.9352, lng: 77.6245 },
  hyderabad: { lat: 17.4435, lng: 78.3489 },
  chennai: { lat: 13.0067, lng: 80.2425 },
  kochi: { lat: 10.0439, lng: 76.3275 },
  coimbatore: { lat: 11.0247, lng: 77.0028 },
  pune: { lat: 18.5679, lng: 73.9143 },
  mumbai: { lat: 19.1032, lng: 72.8371 },
  ahmedabad: { lat: 23.0365, lng: 72.5515 },
  kolkata: { lat: 22.4989, lng: 88.3714 },
  bhubaneswar: { lat: 20.3548, lng: 85.8189 },
  patna: { lat: 25.6139, lng: 85.1185 },
  indore: { lat: 22.6894, lng: 75.8648 },
  guwahati: { lat: 26.1542, lng: 91.6626 },
};

export interface ResolvedHostelLocation {
  hostelName: string;
  area: string;
  city: string;
  address: string;
  wardenName?: string;
  curfew?: string;
  lat: number;
  lng: number;
  nearestCampus: CampusLandmark | null;
  distanceKm: number | null;
  walkMinutes: number | null;
  autoMinutes: number | null;
}

export function resolveLocationFromHostel(hostel: HostelListing): ResolvedHostelLocation {
  const coords = getHostelMapCoords(hostel);
  const nearby = getNearbyCampusesForHostel(hostel);
  const primary = nearby[0] ?? null;

  return {
    hostelName: hostel.name,
    area: hostel.area,
    city: hostel.city,
    address: hostel.address,
    wardenName: hostel.wardenName,
    curfew: hostel.curfew,
    lat: coords.lat,
    lng: coords.lng,
    nearestCampus: primary?.campus ?? null,
    distanceKm: primary?.distanceKm ?? hostel.distanceToCampusKm,
    walkMinutes: primary?.walkMinutes ?? estimateWalkMinutes(hostel.distanceToCampusKm),
    autoMinutes: primary?.autoMinutes ?? estimateAutoMinutes(hostel.distanceToCampusKm),
  };
}

export function resolveLocationFromBooking(
  booking: HostelBooking,
  allHostels: HostelListing[]
): ResolvedHostelLocation {
  const matched =
    allHostels.find((h) => h.id === booking.hostelId) ??
    allHostels.find(
      (h) =>
        h.name.toLowerCase() === booking.hostelName.toLowerCase() &&
        h.city.toLowerCase() === booking.city.toLowerCase()
    );

  if (matched) {
    return resolveLocationFromHostel(matched);
  }

  const cityKey = booking.city.toLowerCase();
  const baseCoords = FALLBACK_CITY_COORDS[cityKey] ?? { lat: 21.7679, lng: 78.8718 };
  const cityCampuses = INDIA_CAMPUSES.filter(
    (c) => c.city.toLowerCase() === cityKey
  );
  const nearestCampus = cityCampuses[0] ?? null;
  const distKm = nearestCampus
    ? Math.max(
        0.5,
        computeExactDistanceKm(
          baseCoords.lat,
          baseCoords.lng,
          nearestCampus.lat,
          nearestCampus.lng
        )
      )
    : null;

  return {
    hostelName: booking.hostelName,
    area: booking.area,
    city: booking.city,
    address: `${booking.area}, ${booking.city}`,
    lat: baseCoords.lat,
    lng: baseCoords.lng,
    nearestCampus,
    distanceKm: distKm,
    walkMinutes: distKm !== null ? estimateWalkMinutes(distKm) : null,
    autoMinutes: distKm !== null ? estimateAutoMinutes(distKm) : null,
  };
}

interface BookedMapCanvasProps {
  location: ResolvedHostelLocation;
  roomType?: string;
  moveInDate?: string;
}

function BookedMapCanvas({ location, roomType, moveInDate }: BookedMapCanvasProps) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const apiStatus = useApiLoadingStatus();

  const overlaysRef = useRef<Array<google.maps.Circle | google.maps.Polyline>>([]);
  const quotaSignaledRef = useRef(false);
  const [infoOpen, setInfoOpen] = useState(true);

  const hostelLat = location.lat;
  const hostelLng = location.lng;
  const campusLat = location.nearestCampus?.lat ?? null;
  const campusLng = location.nearestCampus?.lng ?? null;

  useEffect(() => {
    if (apiStatus === APILoadingStatus.AUTH_FAILURE && !quotaSignaledRef.current) {
      quotaSignaledRef.current = true;
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, [apiStatus]);

  // Render neighborhood radius ring & campus connector line via refs
  useEffect(() => {
    if (!map || !mapsLib) return;

    for (const overlay of overlaysRef.current) {
      overlay.setMap(null);
    }
    overlaysRef.current = [];

    const created: Array<google.maps.Circle | google.maps.Polyline> = [];

    const hostelRing = new mapsLib.Circle({
      map,
      center: { lat: hostelLat, lng: hostelLng },
      radius: 350,
      strokeColor: '#047857',
      strokeOpacity: 0.7,
      strokeWeight: 1.5,
      fillColor: '#10b981',
      fillOpacity: 0.1,
      clickable: false,
    });
    created.push(hostelRing);

    if (campusLat !== null && campusLng !== null) {
      const routeLine = new mapsLib.Polyline({
        map,
        path: [
          { lat: hostelLat, lng: hostelLng },
          { lat: campusLat, lng: campusLng },
        ],
        geodesic: true,
        clickable: false,
        strokeColor: '#1d4ed8',
        strokeOpacity: 0,
        strokeWeight: 2.5,
        icons: [
          {
            icon: {
              path: 'M 0,-1 0,1',
              strokeOpacity: 0.85,
              strokeColor: '#1d4ed8',
              scale: 2.2,
            },
            offset: '0',
            repeat: '10px',
          },
        ],
      });
      created.push(routeLine);
    }

    overlaysRef.current = created;

    return () => {
      for (const overlay of overlaysRef.current) {
        overlay.setMap(null);
      }
      overlaysRef.current = [];
    };
  }, [map, mapsLib, hostelLat, hostelLng, campusLat, campusLng]);

  // Fit bounds cleanly to show both the booked hostel and its nearest campus
  useEffect(() => {
    if (!map) return;

    if (campusLat !== null && campusLng !== null) {
      const bounds = new google.maps.LatLngBounds();
      bounds.extend({ lat: hostelLat, lng: hostelLng });
      bounds.extend({ lat: campusLat, lng: campusLng });
      map.fitBounds(bounds, 48);

      const listener = google.maps.event.addListenerOnce(map, 'idle', () => {
        const zoom = map.getZoom();
        if (typeof zoom === 'number' && zoom > 16) {
          map.setZoom(16);
        }
      });
      return () => {
        google.maps.event.removeListener(listener);
      };
    }

    map.setCenter({ lat: hostelLat, lng: hostelLng });
    map.setZoom(15);
  }, [map, hostelLat, hostelLng, campusLat, campusLng]);

  return (
    <>
      {/* Nearest Campus Marker */}
      {location.nearestCampus && (
        <AdvancedMarker
          position={{ lat: location.nearestCampus.lat, lng: location.nearestCampus.lng }}
          zIndex={400}
          title={location.nearestCampus.name}
        >
          <div className="campusnest-campus-pin">
            <span className="pin-dot" />
            <span>{location.nearestCampus.shortName}</span>
          </div>
        </AdvancedMarker>
      )}

      {/* Booked Hostel Marker */}
      <AdvancedMarker
        position={{ lat: hostelLat, lng: hostelLng }}
        zIndex={1000}
        title={location.hostelName}
        onClick={() => setInfoOpen((prev) => !prev)}
      >
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white border-2 border-white shadow-md font-sans text-xs font-semibold whitespace-nowrap cursor-pointer">
          <MapPin className="w-3.5 h-3.5 shrink-0" />
          <span>Booked Stay</span>
        </div>
      </AdvancedMarker>

      {infoOpen && (
        <InfoWindow
          position={{ lat: hostelLat, lng: hostelLng }}
          pixelOffset={[0, -30]}
          onCloseClick={() => setInfoOpen(false)}
        >
          <div className="campusnest-popup p-0.5">
            <div className="popup-kicker">
              Confirmed Stay{roomType ? ` · ${roomType}` : ''}
            </div>
            <div className="popup-title">{location.hostelName}</div>
            <div className="popup-meta">{location.address}</div>
            {moveInDate && (
              <div className="popup-metric">Move-in: {moveInDate}</div>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function BookedMapStatusOverlay() {
  const status = useApiLoadingStatus();
  if (status !== APILoadingStatus.FAILED && status !== APILoadingStatus.AUTH_FAILURE) {
    return null;
  }
  return (
    <div className="absolute inset-0 z-10 bg-slate-50/95 flex items-center justify-center p-4 text-center">
      <div className="max-w-xs space-y-1.5">
        <AlertTriangle className="w-5 h-5 text-amber-600 mx-auto" />
        <p className="text-xs font-semibold text-slate-900">
          Interactive map preview unavailable
        </p>
        <p className="text-[11px] text-slate-600">
          Use the Get Directions link below to open turn-by-turn navigation in Google Maps.
        </p>
      </div>
    </div>
  );
}

interface BookedHostelLocationMapProps {
  location: ResolvedHostelLocation;
  roomType?: string;
  moveInDate?: string;
  compact?: boolean;
}

export function BookedHostelLocationMap({
  location,
  roomType,
  moveInDate,
  compact = false,
}: BookedHostelLocationMapProps) {
  const [mapType, setMapType] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [copied, setCopied] = useState(false);

  const coordsText = `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`;
  const directionsUrl = useMemo(() => {
    const destination = `${location.lat},${location.lng}`;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
  }, [location.lat, location.lng]);

  const mapsPlaceUrl = useMemo(() => {
    const query = `${location.lat},${location.lng}`;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }, [location.lat, location.lng]);

  const handleCopyCoords = async () => {
    try {
      await navigator.clipboard.writeText(`${location.hostelName} — ${location.address} (${coordsText})`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be restricted in some preview frames
    }
  };

  const hasApiKey = GOOGLE_MAPS_API_KEY.length > 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header Strip */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
            <Navigation className="w-3 h-3 shrink-0" />
            Verified Hostel Location Pin
          </p>
          <p className="text-xs font-semibold text-slate-900 truncate">
            {location.area}, {location.city}
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md shrink-0">
          <button
            type="button"
            onClick={() => setMapType('roadmap')}
            className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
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
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
              mapType === 'hybrid'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3 h-3" />
            Satellite
          </button>
        </div>
      </div>

      {/* Google Maps Viewport */}
      <div
        aria-label={`Google Map location for ${location.hostelName}`}
        className={`w-full relative ${compact ? 'h-[230px]' : 'h-[290px]'}`}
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
              gestureHandling="cooperative"
              defaultCenter={{ lat: location.lat, lng: location.lng }}
              defaultZoom={15}
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={true}
              style={{ width: '100%', height: '100%' }}
            >
              <BookedMapCanvas
                location={location}
                roomType={roomType}
                moveInDate={moveInDate}
              />
            </GoogleMap>
            <BookedMapStatusOverlay />
          </APIProvider>
        ) : (
          <div className="w-full h-full bg-slate-50 flex items-center justify-center p-4 text-center">
            <div className="space-y-1.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 mx-auto" />
              <p className="text-xs font-semibold text-slate-900">
                Google Maps API key not configured
              </p>
              <p className="text-[11px] text-slate-600">
                Use Get Directions below to navigate directly to the hostel.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Address, Campus Proximity & Navigation Actions */}
      <div className="p-4 space-y-3 border-t border-slate-200">
        <div className="space-y-1.5 text-xs text-slate-600">
          <p className="flex items-start gap-2 text-slate-800">
            <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
            <span className="leading-snug">{location.address}</span>
          </p>

          {location.nearestCampus && location.distanceKm !== null && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                <GraduationCap className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                {location.nearestCampus.shortName}
              </span>
              <span className="text-slate-300">·</span>
              <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                {formatDistanceLabel(location.distanceKm)}
              </span>
              {location.walkMinutes !== null && location.autoMinutes !== null && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600 tabular-nums">
                    <Footprints className="w-3 h-3 text-slate-400" />
                    {location.walkMinutes}m walk / {location.autoMinutes}m auto
                  </span>
                </>
              )}
            </p>
          )}

          {location.wardenName && (
            <p className="flex items-center gap-2 text-slate-600">
              <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Check-in Warden: {location.wardenName}</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            GPS {coordsText}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyCoords()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-3 h-3 text-emerald-700" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              {copied ? 'Copied' : 'Copy Address'}
            </button>

            <a
              href={mapsPlaceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              Open Map
              <ExternalLink className="w-3 h-3" />
            </a>

            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Navigation className="w-3 h-3" />
              Get Directions
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
