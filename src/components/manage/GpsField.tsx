"use client";

import { Crosshair, LoaderCircle } from "lucide-react";
import { useState } from "react";

/** Loose box around Abia State, used only to warn about a position elsewhere. */
const ABIA_BOUNDS = { minLat: 4.6, maxLat: 6.3, minLng: 7.0, maxLng: 8.1 };

function str(value: unknown): string {
  return value == null ? "" : String(value);
}

/**
 * Latitude and longitude inputs for a facility, with a button that fills them
 * from the device's GPS. Hidden inputs carry the fix's accuracy and time, and
 * the coordinates they belong to: the server keeps them only while the
 * submitted coordinates still match, so typing over a captured position
 * drops the "captured on site" details.
 */
export default function GpsField({
  values = {},
  inputClass,
}: {
  values?: Record<string, unknown>;
  /** the shared text-input class from forms.tsx (passed in to avoid an import cycle) */
  inputClass: string;
}) {
  const [lat, setLat] = useState(str(values.latitude));
  const [lng, setLng] = useState(str(values.longitude));
  const hadCapture = values.gps_captured_at != null && values.gps_captured_at !== "";
  const [capture, setCapture] = useState({
    lat: hadCapture ? str(values.latitude) : "",
    lng: hadCapture ? str(values.longitude) : "",
    accuracy: str(values.gps_accuracy_m),
    at: str(values.gps_captured_at),
    isNew: false,
  });
  const [status, setStatus] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  const locate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus({ busy: false, error: "This browser cannot read GPS. Type the coordinates instead." });
      return;
    }
    setStatus({ busy: true, error: null });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = pos.coords.latitude.toFixed(6);
        const nextLng = pos.coords.longitude.toFixed(6);
        setLat(nextLat);
        setLng(nextLng);
        setCapture({
          lat: nextLat,
          lng: nextLng,
          accuracy: String(Math.round(pos.coords.accuracy * 10) / 10),
          at: new Date(pos.timestamp).toISOString(),
          isNew: true,
        });
        setStatus({ busy: false, error: null });
      },
      (err) => {
        const error =
          err.code === err.PERMISSION_DENIED
            ? "Location permission was refused. Allow location for this site, or type the coordinates."
            : err.code === err.TIMEOUT
              ? "No GPS fix yet. Step outside or wait a moment, then try again."
              : "Could not read the position. Try again, or type the coordinates.";
        setStatus({ busy: false, error });
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
    );
  };

  const captureMatches = capture.at !== "" && capture.lat === lat.trim() && capture.lng === lng.trim();
  const latNum = Number(lat);
  const lngNum = Number(lng);
  const outsideAbia =
    lat.trim() !== "" &&
    lng.trim() !== "" &&
    Number.isFinite(latNum) &&
    Number.isFinite(lngNum) &&
    (latNum < ABIA_BOUNDS.minLat || latNum > ABIA_BOUNDS.maxLat || lngNum < ABIA_BOUNDS.minLng || lngNum > ABIA_BOUNDS.maxLng);

  return (
    <div className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">GPS position</span>
          <span className="ml-2 text-[11px] text-zinc-400">Stand at the facility entrance and capture, or type decimal degrees.</span>
        </div>
        <button
          type="button"
          onClick={locate}
          disabled={status.busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-600 dark:text-zinc-100 dark:hover:bg-zinc-800"
        >
          {status.busy ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
          ) : (
            <Crosshair className="h-3.5 w-3.5" strokeWidth={1.5} />
          )}
          {status.busy ? "Reading GPS…" : "Use my current location"}
        </button>
      </div>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[11px] text-zinc-500">Latitude (Abia ≈ 4.7 to 6.2)</span>
          <input
            type="number"
            step="any"
            name="latitude"
            inputMode="decimal"
            placeholder="e.g. 5.5330"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] text-zinc-500">Longitude (Abia ≈ 7.0 to 8.0)</span>
          <input
            type="number"
            step="any"
            name="longitude"
            inputMode="decimal"
            placeholder="e.g. 7.4830"
            value={lng}
            onChange={(e) => setLng(e.target.value)}
            className={inputClass}
          />
        </label>
      </div>
      <input type="hidden" name="gps_capture_lat" value={capture.lat} />
      <input type="hidden" name="gps_capture_lng" value={capture.lng} />
      <input type="hidden" name="gps_accuracy_m" value={capture.accuracy} />
      <input type="hidden" name="gps_captured_at" value={capture.at} />
      <input type="hidden" name="gps_capture_new" value={capture.isNew ? "1" : ""} />
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-500" aria-live="polite">
        {status.error ? (
          <span className="text-red-700 dark:text-red-400">{status.error}</span>
        ) : captureMatches ? (
          <>
            Captured by GPS{capture.accuracy ? `, accurate to ±${Math.round(Number(capture.accuracy))} m` : ""}
            {Number(capture.accuracy) > 50 ? " — weak fix; capture again outdoors if you can." : "."}
          </>
        ) : lat || lng ? (
          "Typed in. A map shows on the facility page once both are filled in."
        ) : (
          "No position yet."
        )}
        {outsideAbia && (
          <span className="block text-amber-700 dark:text-amber-400">
            This position is outside Abia State. Check the numbers (latitude first, then longitude).
          </span>
        )}
      </p>
    </div>
  );
}
