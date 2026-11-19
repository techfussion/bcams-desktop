/**
 * BCAMS Geolocation & Geofence Service
 * 
 * Secure desktop/web geolocation capture with strict permissions and error reporting.
 * Real coordinates capture, no fallbacks, Haversine distance validation against institutional policy.
 */
import type { GeoLocation, Policy, PolicyGeofenceValue } from '@/types';

export interface LocationCaptureResult {
  success: boolean;
  coords?: {
    latitude: number;
    longitude: number;
    accuracy?: number;
  };
  error?: {
    code: 'PERMISSION_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'NOT_SUPPORTED' | 'UNKNOWN';
    message: string;
  };
}

export async function captureCurrentCoordinates(): Promise<LocationCaptureResult> {
  if (typeof window === 'undefined' || !navigator.geolocation) {
    return {
      success: false,
      error: {
        code: 'NOT_SUPPORTED',
        message: 'Geolocation API is unavailable in this environment.',
      },
    };
  }

  const queryPosition = (options: PositionOptions): Promise<GeolocationPosition> => {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, options);
    });
  };

  try {
    // Attempt 1: High accuracy (GPS hardware or precise sensor) with 6-second timeout
    const position = await queryPosition({
      enableHighAccuracy: true,
      timeout: 6000,
      maximumAge: 0,
    });
    return {
      success: true,
      coords: {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
      },
    };
  } catch (err: any) {
    // If permission denied, do not retry
    if (err?.code === 1) {
      return {
        success: false,
        error: {
          code: 'PERMISSION_DENIED',
          message: 'Location access was denied. Please grant location permissions in your system settings.',
        },
      };
    }

    // Attempt 2: Standard network/Wi-Fi positioning fallback with 8-second timeout
    try {
      const position = await queryPosition({
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 300000,
      });
      return {
        success: true,
        coords: {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        },
      };
    } catch (fallbackErr: any) {
      let code: NonNullable<LocationCaptureResult['error']>['code'] = 'UNKNOWN';
      let message = fallbackErr?.message || 'Failed to capture geolocation.';

      switch (fallbackErr?.code) {
        case 1:
          code = 'PERMISSION_DENIED';
          message = 'Location access was denied. Please grant location permissions in your system settings.';
          break;
        case 2:
          code = 'POSITION_UNAVAILABLE';
          message = 'Current location coordinates could not be determined by device hardware.';
          break;
        case 3:
          code = 'TIMEOUT';
          message = 'Location request timed out. Please check device connectivity and retry.';
          break;
      }

      return {
        success: false,
        error: { code, message },
      };
    }
  }
}

/**
 * Calculates Haversine distance in metres between two geographic coordinates
 */
export function calculateHaversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in metres
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * Validates a coordinate against the active institutional geofence policy.
 */
export function validateGeofenceAgainstPolicy(
  currentLocation: GeoLocation,
  policies: Policy[]
): {
  status: 'inside' | 'outside' | 'unavailable';
  distanceMeters?: number;
  allowedRadiusMeters?: number;
} {
  const geofencePolicy = policies.find(
    p => (p.type === 'geofence_radius' || p.type === 'geofence_configuration') && p.isActive
  );

  if (!geofencePolicy) {
    return { status: 'unavailable' };
  }

  let centerLat: number | undefined;
  let centerLon: number | undefined;
  let allowedRadius = 200;

  if (typeof geofencePolicy.value === 'object' && geofencePolicy.value !== null) {
    const val = geofencePolicy.value as PolicyGeofenceValue;
    centerLat = val.latitude;
    centerLon = val.longitude;
    if (val.radiusMeters) allowedRadius = val.radiusMeters;
  } else if (typeof geofencePolicy.value === 'number') {
    allowedRadius = geofencePolicy.value;
  }

  if (centerLat === undefined || centerLon === undefined) {
    return { status: 'unavailable', allowedRadiusMeters: allowedRadius };
  }

  const distance = calculateHaversineDistanceMeters(
    currentLocation.latitude,
    currentLocation.longitude,
    centerLat,
    centerLon
  );

  return {
    status: distance <= allowedRadius ? 'inside' : 'outside',
    distanceMeters: Math.round(distance),
    allowedRadiusMeters: allowedRadius,
  };
}
