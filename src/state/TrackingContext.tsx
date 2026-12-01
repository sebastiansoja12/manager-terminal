import * as Location from "expo-location";
import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import {isTransientSendError} from "../terminal/outbox";
import {
    FLUSH_INTERVAL_MS,
    LOCATION_DISTANCE_METERS,
    LOCATION_INTERVAL_MS,
    TrackingState,
    acknowledgeBatch,
    completeTrackingSession,
    isGoneTrackingSession,
    nextBatch,
    recordReading,
    startTracking,
} from "../terminal/tracking";
import {readJson, writeJson} from "./storage";
import {useTerminal} from "./TerminalContext";

const TRACKING_KEY = "terminal.fleetTracking";

type TrackingContextState = {
    ready: boolean;
    tracking: TrackingState | null;
    busy: boolean;
    error: string | null;
    start: (vehicleId: number | string | null) => Promise<void>;
    stop: () => Promise<boolean>;
};

const TrackingContext = createContext<TrackingContextState | null>(null);

export function TrackingProvider({children}: {children: React.ReactNode}) {
    const {client, device, user} = useTerminal();
    const [tracking, setTracking] = useState<TrackingState | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const trackingRef = useRef<TrackingState | null>(null);
    const flushingRef = useRef<Promise<boolean> | null>(null);
    const stoppingRef = useRef(false);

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

    const flush = useCallback((): Promise<boolean> => {
        if (flushingRef.current) {
            return flushingRef.current;
        }
        const current = trackingRef.current;
        if (!current) {
            return Promise.resolve(true);
        }
        if (!client) {
            return Promise.resolve(false);
        }
        const batch = nextBatch(current);
        if (!batch.length) {
            return Promise.resolve(true);
        }
        const request = client.reportPositions(current.sessionId, batch).then(() => {
            update((latest) => latest.sessionId === current.sessionId ? acknowledgeBatch(latest, batch) : latest);
            setError(null);
            return true;
        }).catch((exception: unknown) => {
            if (isGoneTrackingSession(exception)) {
                if (trackingRef.current?.sessionId === current.sessionId) { store(null); }
                setError("Zapisana sesja GPS została zakończona lub nie należy do tego operatora.");
                return true;
            } else if (!isTransientSendError(exception)) {
                setError((exception as Error).message);
            }
            return false;
        }).finally(() => { flushingRef.current = null; });
        flushingRef.current = request;
        return request;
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
            (reading) => {
                if (!stoppingRef.current) { update((current) => recordReading(current, reading)); }
            },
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
        if (!loaded) {
            return false;
        }
        const current = trackingRef.current;
        if (!current) {
            return true;
        }
        if (!client || stoppingRef.current) {
            return false;
        }
        stoppingRef.current = true;
        setBusy(true);
        try {
            if (!await completeTrackingSession(() => trackingRef.current, flush,
                (sessionId) => client.finishTrackingSession(sessionId))) {
                setError("Nie wysłano wszystkich pozycji GPS. Trasa pozostaje aktywna — spróbuj ponownie po odzyskaniu połączenia.");
                return false;
            }
            store(null);
            setError(null);
            return true;
        } catch (exception) {
            if (isGoneTrackingSession(exception)) {
                store(null);
                setError(null);
                return true;
            } else {
                setError(`Nie udało się zakończyć trasy: ${(exception as Error).message}`);
                return false;
            }
        } finally {
            stoppingRef.current = false;
            setBusy(false);
        }
    }, [client, flush, store, loaded]);

    const value = useMemo(() => ({ready: loaded, tracking, busy, error, start, stop}), [loaded, tracking, busy, error, start, stop]);

    return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export const useTracking = () => {
    const context = useContext(TrackingContext);
    if (!context) {
        throw new Error("useTracking must be used within TrackingProvider");
    }
    return context;
};
