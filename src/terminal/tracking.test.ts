import assert from "node:assert/strict";
import {test} from "node:test";
import {acknowledgeBatch, MAX_BATCH_SIZE, MAX_BUFFERED_SAMPLES, nextBatch, recordReading, startTracking} from "./tracking.ts";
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
