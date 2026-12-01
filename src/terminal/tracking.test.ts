import assert from "node:assert/strict";
import {test} from "node:test";
import {acknowledgeBatch, completeTrackingSession, isGoneTrackingSession, MAX_BATCH_SIZE, MAX_BUFFERED_SAMPLES, nextBatch, recordReading, startTracking} from "./tracking.ts";
import type {LocationReading, TrackingState} from "./tracking.ts";

const reading = (latitude: number, speed: number | null = 5, heading: number | null = 90): LocationReading => ({
    coords: {latitude, longitude: 21.0122, accuracy: 8, speed, heading},
    timestamp: Date.parse("2026-11-05T08:00:00Z"),
});

const withReadings = (count: number): TrackingState => {
    let state = startTracking("123");
    for (let index = 0; index < count; index += 1) {
        state = recordReading(state, reading(52 + index / 1000));
    }
    return state;
};

test("numbers readings with consecutive sequences", () => {
    const state = withReadings(3);
    assert.deepEqual(state.buffer.map((sample) => sample.sequence), [1, 2, 3]);
    assert.equal(state.nextSequence, 4);
});

test("treats negative speed and heading as unknown", () => {
    const state = recordReading(startTracking("123"), reading(52, -1, -1));
    assert.equal(state.buffer[0].speedMetersPerSecond, null);
    assert.equal(state.buffer[0].headingDegrees, null);
    assert.equal(state.buffer[0].recordedAt, "2026-11-05T08:00:00.000Z");
});

test("limits batch size and keeps the rest buffered after acknowledgement", () => {
    const state = withReadings(MAX_BATCH_SIZE + 5);
    const batch = nextBatch(state);
    assert.equal(batch.length, MAX_BATCH_SIZE);
    const acknowledged = acknowledgeBatch(state, batch, new Date("2026-11-05T08:01:00Z"));
    assert.deepEqual(acknowledged.buffer.map((sample) => sample.sequence), [201, 202, 203, 204, 205]);
    assert.equal(acknowledged.lastSentAt, "2026-11-05T08:01:00.000Z");
});

test("keeps readings recorded while a batch was in flight", () => {
    const state = withReadings(2);
    const batch = nextBatch(state);
    const later = recordReading(state, reading(53));
    assert.deepEqual(acknowledgeBatch(later, batch).buffer.map((sample) => sample.sequence), [3]);
});

test("drops the oldest readings when the buffer is full", () => {
    const state = withReadings(MAX_BUFFERED_SAMPLES + 2);
    assert.equal(state.buffer.length, MAX_BUFFERED_SAMPLES);
    assert.equal(state.buffer[0].sequence, 3);
});

test("drains every buffered batch before finishing a tracking session", async () => {
    let state = withReadings(MAX_BATCH_SIZE * 2 + 5);
    const events: string[] = [];
    assert.equal(await completeTrackingSession(() => state, async () => {
        const batch = nextBatch(state);
        events.push(`positions:${batch.length}`);
        state = acknowledgeBatch(state, batch);
        return true;
    }, async (id) => {
        assert.equal(id, "123");
        assert.equal(state.buffer.length, 0);
        events.push("finish");
    }), true);
    assert.deepEqual(events, ["positions:200", "positions:200", "positions:5", "finish"]);
});

test("waits for an already in-flight batch before finishing", async () => {
    let state = withReadings(2);
    let acknowledge: () => void = () => assert.fail("No request started");
    const request = new Promise<boolean>((resolve) => {
        acknowledge = () => { state = acknowledgeBatch(state, nextBatch(state)); resolve(true); };
    });
    let finished = false;
    const completion = completeTrackingSession(() => state, () => request, async () => { finished = true; });
    await Promise.resolve();
    assert.equal(finished, false);
    acknowledge();
    assert.equal(await completion, true);
    assert.equal(finished, true);
});

test("keeps buffered readings and does not finish on a failed position upload", async () => {
    const state = withReadings(2);
    assert.equal(await completeTrackingSession(() => state, async () => false,
        async () => assert.fail("Unsent positions must remain available")), false);
    assert.equal(state.buffer.length, 2);
});

test("stops rather than looping if a flush reports success without acknowledging readings", async () => {
    const state = withReadings(2);
    assert.equal(await completeTrackingSession(() => state, async () => true,
        async () => assert.fail("No progress was made")), false);
});

test("does not finish another session when the tracked session changes during upload", async () => {
    let state = withReadings(2);
    assert.equal(await completeTrackingSession(() => state, async () => { state = startTracking("new-session"); return true; },
        async () => assert.fail("The session changed")), false);
    assert.equal(state.sessionId, "new-session");
});

test("handles a session already removed by the server and an idle tracker", async () => {
    let state: TrackingState | null = withReadings(2);
    assert.equal(await completeTrackingSession(() => state, async () => { state = null; return true; },
        async () => assert.fail("Session is already gone")), true);
    assert.equal(await completeTrackingSession(() => null, async () => assert.fail("No positions"),
        async () => assert.fail("No session")), true);
});

test("propagates a failed finish request so the session can be retried", async () => {
    const state = startTracking("123");
    await assert.rejects(completeTrackingSession(() => state, async () => assert.fail("No positions"),
        async () => { throw new Error("Finish timeout"); }), /Finish timeout/);
    assert.equal(state.sessionId, "123");
});

test("does not discard GPS readings for general authorization or network failures", () => {
    assert.equal(isGoneTrackingSession({status: 403}), false);
    assert.equal(isGoneTrackingSession({status: 403, details: {detail: "User does not have required permissions"}}), false);
    assert.equal(isGoneTrackingSession({status: 0}), false);
    assert.equal(isGoneTrackingSession({status: 401}), false);
    assert.equal(isGoneTrackingSession({status: 404}), true);
    assert.equal(isGoneTrackingSession({status: 409}), true);
    assert.equal(isGoneTrackingSession({status: 403, details: {detail: "Tracking session belongs to another driver"}}), true);
});
