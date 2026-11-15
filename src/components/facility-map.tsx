import { MapView } from "ground-js/react";
import "ground-js/style.css";
import type { Entity } from "@/lib/types";

/** Loose box around Abia State, used only to warn about mistyped coordinates. */
const ABIA_BOUNDS = { minLat: 4.6, maxLat: 6.3, minLng: 7.0, maxLng: 8.1 };

/**
 * Map tiles for ground.js. `cache: true` keeps every tile the map draws in the
 * browser, so a facility viewed once with a connection still draws without one.
 * These are OpenStreetMap's donated vector tiles (modest traffic only); swap the
 * URL here when the state hosts its own or buys a tile service.
 */
const FACILITY_TILES = {
  url: "https://vector.openstreetmap.org/shortbread_v1/{z}/{x}/{y}.mvt",
  format: "vector" as const,
  maxNativeZoom: 14,
  cache: true,
  attribution: [
    { text: "ground.js", flag: "nigeria" as const },
    { text: "© OpenStreetMap contributors", href: "https://www.openstreetmap.org/copyright" },
  ],
};

/** The facility's position, or null when it has none (or an unusable one). */
export function facilityCoordinates(
  entity: Pick<Entity, "latitude" | "longitude">
): { lat: number; lng: number } | null {
  if (entity.latitude == null || entity.longitude == null) return null;
  const lat = Number(entity.latitude);
  const lng = Number(entity.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function formatDegrees(value: number, positive: string, negative: string): string {
  return `${Math.abs(value).toFixed(5)}° ${value >= 0 ? positive : negative}`;
}

/**
 * Map of one facility, drawn with ground.js. Renders nothing when the facility
 * has no coordinates.
 */
export function FacilityMap({ entity }: { entity: Entity }) {
  const point = facilityCoordinates(entity);
  if (!point) return null;
  const { lat, lng } = point;

  const largerMapUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

  const outsideAbia =
    lat < ABIA_BOUNDS.minLat || lat > ABIA_BOUNDS.maxLat || lng < ABIA_BOUNDS.minLng || lng > ABIA_BOUNDS.maxLng;

  const details = [`${formatDegrees(lat, "N", "S")}, ${formatDegrees(lng, "E", "W")}`];
  if (entity.gps_accuracy_m != null) details.push(`accurate to ±${Math.round(Number(entity.gps_accuracy_m))} m`);
  if (entity.gps_captured_at) {
    const captured = new Date(entity.gps_captured_at);
    if (!Number.isNaN(captured.getTime())) {
      details.push(
        `captured ${captured.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`
      );
    }
  }

  return (
    <section className="card overflow-hidden">
      <MapView
        center={point}
        zoom={15}
        height={288}
        source={FACILITY_TILES}
        theme="auto"
        touchMode="cooperative"
        label={`Location of ${entity.name}`}
        markers={[{ position: point, label: entity.name, popup: entity.name }]}
      />
      <div className="card-pad flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-zinc-900">Location</div>
          <div className="mt-0.5 text-xs tabular-nums text-zinc-500">{details.join(" · ")}</div>
          {outsideAbia && (
            <div className="mt-1 text-xs font-medium text-amber-700">
              These coordinates fall outside Abia State. Check the latitude and longitude.
            </div>
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
          <a href={directionsUrl} target="_blank" rel="noreferrer" className="text-emerald-800 underline">
            Get directions
          </a>
          <a href={largerMapUrl} target="_blank" rel="noreferrer" className="text-emerald-800 underline">
            Open larger map
          </a>
        </div>
      </div>
    </section>
  );
}
