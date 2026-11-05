import * as Location from "expo-location";
import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {ApiError} from "../api/client";
import {isTransientSendError} from "../terminal/outbox";
import {
    FLUSH_INTERVAL_MS,
    LOCATION_DISTANCE_METERS,
    LOCATION_INTERVAL_MS,
    TrackingState,
    acknowledgeBatch,
    nextBatch,
    recordReading,
    startTracking,
} from "../terminal/tracking";
import {readJson, writeJson} from "./storage";
import {useTerminal} from "./TerminalContext";

const TRACKING_KEY = "terminal.fleetTracking";

type TrackingContextState = {
    tracking: TrackingState | null;
    busy: boolean;
    error: string | null;
    start: (vehicleId: number | string | null) => Promise<void>;
    stop: () => Promise<void>;
};

const TrackingContext = createContext<TrackingContextState | null>(null);

// The manager rejects positions for a finished, unknown or foreign session; retrying will not help.
const isSessionGone = (error: unknown) =>
    error instanceof ApiError && (error.status === 403 || error.status === 404 || error.status === 409);

export function TrackingProvider({children}: {children: React.ReactNode}) {
    const {client, device, user} = useTerminal();
    const [tracking, setTracking] = useState<TrackingState | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const trackingRef = useRef<TrackingState | null>(null);
    const flushingRef = useRef(false);

    const store = useCallback((next: TrackingState | null) => {
        trackingRef.current = next;
        setTracking(next);
        writeJson(TRACKING_KEY, next);
    }, []);

    const update = useCallback((change: (current: TrackingState) => TrackingState) => {
        if (trackingRef.current) {
            store(change(trackingRef.current));
        }
    }, [store]);

    useEffect(() => {
        readJson<TrackingState | null>(TRACKING_KEY, null).then((stored) => {
            trackingRef.current = stored;
            setTracking(stored);
            setLoaded(true);
        });
    }, []);

    const flush = useCallback(async () => {
        const current = trackingRef.current;
        if (!client || !current || flushingRef.current) {
            return;
        }
        const batch = nextBatch(current);
        if (!batch.length) {
            return;
        }
        flushingRef.current = true;
        try {
            await client.reportPositions(current.sessionId, batch);
            update((latest) => acknowledgeBatch(latest, batch));
            setError(null);
        } catch (exception) {
            if (isSessionGone(exception)) {
                store(null);
                setError("Trasa została zakończona w managerze. Rozpocznij ją ponownie.");
            } else if (!isTransientSendError(exception)) {
                setError((exception as Error).message);
            }
        } finally {
            flushingRef.current = false;
        }
    }, [client, store, update]);

    const sessionId = tracking?.sessionId || null;

    useEffect(() => {
        if (!loaded || !sessionId || !user) {
            return;
        }
        let subscription: Location.LocationSubscription | null = null;
        let cancelled = false;
        Location.watchPositionAsync(
            {accuracy: Location.Accuracy.High, timeInterval: LOCATION_INTERVAL_MS, distanceInterval: LOCATION_DISTANCE_METERS},
            (reading) => update((current) => recordReading(current, reading)),
            (reason) => setError(`Błąd GPS: ${reason}`),
        ).then((created) => {
            if (cancelled) {
                created.remove();
            } else {
                subscription = created;
            }
        }).catch((exception: Error) => setError(`Nie udało się uruchomić GPS: ${exception.message}`));
        const timer = setInterval(flush, FLUSH_INTERVAL_MS);
        return () => {
            cancelled = true;
            subscription?.remove();
            clearInterval(timer);
        };
    }, [loaded, sessionId, user, update, flush]);

    const start = useCallback(async (vehicleId: number | string | null) => {
        if (!client || !device) {
            throw new Error("Urządzenie nie jest aktywowane");
        }
        setBusy(true);
        try {
            const permission = await Location.requestForegroundPermissionsAsync();
            if (!permission.granted) {
                throw new Error("Brak zgody na dostęp do lokalizacji. Włącz ją w ustawieniach telefonu.");
            }
            const newSessionId = await client.startTrackingSession(device.deviceId, vehicleId);
            store(startTracking(newSessionId));
            setError(null);
        } catch (exception) {
            setError((exception as Error).message);
        } finally {
            setBusy(false);
        }
    }, [client, device, store]);

    const stop = useCallback(async () => {
        const current = trackingRef.current;
        if (!client || !current) {
            return;
        }
        setBusy(true);
        try {
            await flush();
            await client.finishTrackingSession(current.sessionId);
            store(null);
            setError(null);
        } catch (exception) {
            if (isSessionGone(exception)) {
                store(null);
                setError(null);
            } else {
                setError(`Nie udało się zakończyć trasy: ${(exception as Error).message}`);
            }
        } finally {
            setBusy(false);
        }
    }, [client, flush, store]);

    const value = useMemo(() => ({tracking, busy, error, start, stop}), [tracking, busy, error, start, stop]);

    return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export const useTracking = () => {
    const context = useContext(TrackingContext);
    if (!context) {
        throw new Error("useTracking must be used within TrackingProvider");
    }
    return context;
};
