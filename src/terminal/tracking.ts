export type PositionSample = {
    sequence: number;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    speedMetersPerSecond: number | null;
    headingDegrees: number | null;
    recordedAt: string;
};

// Survives app restarts, so positions recorded without network are sent once the connection is back.
export type TrackingState = {
    sessionId: string;
    startedAt: string;
    nextSequence: number;
    buffer: PositionSample[];
    lastSentAt: string | null;
};

export type LocationReading = {
    coords: {
        latitude: number;
        longitude: number;
        accuracy: number | null;
        speed: number | null;
        heading: number | null;
    };
    timestamp: number;
};

export const LOCATION_INTERVAL_MS = 15_000;
export const LOCATION_DISTANCE_METERS = 50;
export const FLUSH_INTERVAL_MS = 30_000;
export const MAX_BATCH_SIZE = 200;
export const MAX_BUFFERED_SAMPLES = 2_000;

export const isGoneTrackingSession = (error: unknown): boolean => {
    if (!error || typeof error !== "object" || !("status" in error)) {
        return false;
    }
    if (error.status === 404 || error.status === 409) {
        return true;
    }
    return error.status === 403 && "details" in error && error.details !== null
        && typeof error.details === "object" && "detail" in error.details
        && error.details.detail === "Tracking session belongs to another driver";
};

const nonNegative = (value: number | null | undefined) =>
    value === null || value === undefined || value < 0 || Number.isNaN(value) ? null : value;

export const startTracking = (sessionId: string, now = new Date()): TrackingState => ({
    sessionId,
    startedAt: now.toISOString(),
    nextSequence: 1,
    buffer: [],
    lastSentAt: null,
});

// Platforms report an unknown speed or heading as -1.
export const recordReading = (state: TrackingState, reading: LocationReading): TrackingState => {
    const sample: PositionSample = {
        sequence: state.nextSequence,
        latitude: reading.coords.latitude,
        longitude: reading.coords.longitude,
        accuracyMeters: nonNegative(reading.coords.accuracy),
        speedMetersPerSecond: nonNegative(reading.coords.speed),
        headingDegrees: nonNegative(reading.coords.heading),
        recordedAt: new Date(reading.timestamp).toISOString(),
    };
    return {
        ...state,
        nextSequence: state.nextSequence + 1,
        buffer: [...state.buffer, sample].slice(-MAX_BUFFERED_SAMPLES),
    };
};

export const nextBatch = (state: TrackingState): PositionSample[] => state.buffer.slice(0, MAX_BATCH_SIZE);

export const completeTrackingSession = async (getState: () => TrackingState | null, flush: () => Promise<boolean>,
                                               finish: (sessionId: string) => Promise<void>): Promise<boolean> => {
    const sessionId = getState()?.sessionId;
    if (!sessionId) {
        return true;
    }
    let current = getState();
    while (current?.sessionId === sessionId && current.buffer.length > 0) {
        const size = current.buffer.length;
        if (!await flush()) {
            return false;
        }
        current = getState();
        if (current?.sessionId === sessionId && current.buffer.length >= size) {
            return false;
        }
    }
    if (!current) {
        return true;
    }
    if (current.sessionId !== sessionId) {
        return false;
    }
    await finish(sessionId);
    const latest = getState();
    return !latest || latest.sessionId === sessionId;
};

// Readings recorded while the batch was in flight stay in the buffer.
export const acknowledgeBatch = (state: TrackingState, batch: PositionSample[], now = new Date()): TrackingState => {
    if (!batch.length) {
        return state;
    }
    const lastSequence = batch[batch.length - 1].sequence;
    return {
        ...state,
        buffer: state.buffer.filter((sample) => sample.sequence > lastSequence),
        lastSentAt: now.toISOString(),
    };
};
