import assert from "node:assert/strict";
import {test} from "node:test";
import {announcementIsRead, announcementReadsKey, announcementTime, filterAnnouncements, readAnnouncementReads, readAnnouncements, readMaintenanceStatus, toggleAnnouncementRead} from "./announcements.ts";
const raw = (id: number | string = "1", updatedAt = "2026-11-24T12:00:00.123456789Z") => ({id, title: null, message: "Praca oddziału Łódź", severity: "WARNING", validFrom: null, validTo: null, updatedAt});

test("visible announcements preserve exact IDs, null titles and nanosecond revisions from the actual DTO", () => {
    const result = readAnnouncements([raw("9223372036854775807")]);
    assert.equal(result[0].id, "9223372036854775807"); assert.equal(result[0].title, null);
    assert.equal(result[0].updatedAt, "2026-11-24T12:00:00.123456789Z");
    assert.equal(announcementTime(result[0].updatedAt), Date.parse("2026-11-24T12:00:00.123Z"));
    assert.deepEqual(readAnnouncements([]), []);
});
test("malformed notices, unknown priorities, duplicate IDs and invalid validity dates do not become an empty current list", () => {
    for (const value of [null, {}, [null], [raw(1), raw("1")], [raw(9007199254740992)], [{...raw(), severity: "URGENT"}],
        [{...raw(), updatedAt: "2026-02-30T12:00:00Z"}], [{...raw(), message: " "}], [{...raw(), validFrom: "2026-11-24T12:00:00Z", validTo: "2026-11-24T11:00:00Z"}]]) {
        assert.throws(() => readAnnouncements(value));
    }
});
test("a new version is unread until explicitly selected and read markers contain no announcement content", () => {
    const notices = readAnnouncements([raw("1"), raw("2")]);
    const reads = toggleAnnouncementRead(notices, {}, notices[0]);
    assert.deepEqual(reads, {"1": notices[0].updatedAt}); assert.equal(announcementIsRead(notices[0], reads), true);
    assert.ok(!JSON.stringify(reads).includes(notices[0].message));
    const newer = readAnnouncements([raw("1", "2026-11-24T12:00:00.123456790Z")])[0];
    assert.equal(announcementIsRead(newer, reads), false);
    assert.deepEqual(toggleAnnouncementRead(notices, reads, notices[0]), {});
    assert.throws(() => toggleAnnouncementRead([newer], reads, notices[0]));
    assert.deepEqual(toggleAnnouncementRead([notices[0]], {...reads, "20": notices[0].updatedAt}, notices[0]), {});
});
test("read state is scoped by server and operator and damaged local data never implies already read", () => {
    assert.equal(announcementReadsKey("api", 12), announcementReadsKey("api", "12"));
    assert.notEqual(announcementReadsKey("api", 12), announcementReadsKey("api", 123));
    assert.notEqual(announcementReadsKey("api", 12), announcementReadsKey("other", 12));
    for (const value of [null, [], undefined, {"wrong-id": "2026-11-24T12:00:00Z"}, {"1": "2026-11-24"}, {"1": true}]) { assert.throws(() => readAnnouncementReads(value)); }
    assert.deepEqual(readAnnouncementReads({}), {});
});
test("search matches unaccented terms, unread filtering respects revisions and critical notices stay first", () => {
    const notices = readAnnouncements([raw("1"), {...raw("2"), severity: "CRITICAL", title: "Przerwa Łódź"}, {...raw("3"), severity: "INFO"}]);
    assert.equal(filterAnnouncements(notices, {}, "lodz", false)[0].id, "2");
    const reads = {"2": notices[1].updatedAt};
    assert.deepEqual(filterAnnouncements(notices, reads, "", true).map((entry) => entry.id), ["1", "3"]);
    assert.equal(filterAnnouncements(notices, null, "", true).length, 3);
    assert.equal(filterAnnouncements(notices, reads, "przerwa lodz", false).length, 1);
});
test("maintenance mode requires an explicit boolean and does not infer healthy status from a failed or malformed response", () => {
    assert.deepEqual(readMaintenanceStatus({enabled: true, message: "Prace serwisowe"}), {enabled: true, message: "Prace serwisowe"});
    assert.deepEqual(readMaintenanceStatus({enabled: false, message: null}), {enabled: false, message: null});
    for (const value of [null, {}, {enabled: "false", message: null}, {enabled: false}]) { assert.throws(() => readMaintenanceStatus(value)); }
});
