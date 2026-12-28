// Reading the scheduling tables.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { tableNamed, buildData, minutes, clock } from "../src/scheduling-inputs.js";
import { RULES } from "../rules/scheduling.js";

const lower = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value])));
// A small set of tables to change one thing in.
const tables = (changes = {}) => {
    const all = {
        courses: [{ Course: "A-1", Instructors: "Ada; Bo", Enrollment: 10, Labels: "Core; Lab section", Rooms: "Lecture", "Time Slots": "M && W" },
            { Course: "A-2", Instructors: "Bo", Enrollment: 20, Final: "x" },
            { Course: "Dropped", Instructors: "Cy", Enrollment: 5, Ignore: "x" }],
        rooms: [{ Room: "Den", Capacity: 30, Labels: "Lecture" }, { Room: "Nook", Capacity: 12, Labels: "Lecture; Lab" }],
        "time slots": [{ Slot: "MW9", Days: "MW", Start: "9:00", End: "10:15", Labels: "Long" },
            { Slot: "TTH14", Days: "TTH", Start: 14 / 24, End: 15.25 / 24, Final: "Thursday 13:30 - 16:00" }],
        rules: [],
        ...changes,
    };
    return Object.fromEntries(Object.entries(all).map(([name, rows]) => [name, lower(rows)]));
};
const build = (changes) => buildData(tables(changes), RULES);

test("a tab or file is recognized by its name", () => {
    assert.equal(tableNamed("Time Slots"), "time slots");
    assert.equal(tableNamed("generated_time_slots.csv"), "time slots");
    assert.equal(tableNamed("Courses (spring)"), "courses");
    assert.equal(tableNamed("rules.csv"), "rules");
    assert.equal(tableNamed("Notes"), undefined);
});

test("times are text or the fraction of a day a spreadsheet stores", () => {
    assert.equal(minutes("8:30"), 510);
    assert.equal(minutes("14:05:00"), 845);
    assert.equal(minutes(0.354166666), 510);
    assert.equal(clock(845), "14:05");
    assert.throws(() => minutes("half past 8"), /is not a time/);
});

test("the tables become indices, sets and minutes", () => {
    const { data, warnings } = build();
    assert.deepEqual(warnings, ["Ignored: Dropped"]);
    assert.deepEqual(data.courses.map((course) => course.name), ["A-1", "A-2"]);
    assert.deepEqual(data.instructors.map((person) => [person.name, person.courses]), [["Ada", [0]], ["Bo", [0, 1]]]);
    assert.deepEqual(data.courses[0].instructors, [0, 1]);
    assert.deepEqual([...data.courses[0].rooms], [0, 1]);
    assert.deepEqual([...data.courses[0].slots], [0]);          // meets on Monday and on Wednesday
    assert.deepEqual([...data.courses[1].slots], [0, 1]);       // blank: any slot
    assert.deepEqual(data.slots[1], { name: "TTH14", days: ["T", "TH"], daysText: "TTH", start: 840, end: 915, labels: [],
        final: { day: "Thu", start: 810, end: 960, text: "Thu 13:30-16:00" }, rooms: new Set([0, 1]) });
    assert.equal(data.courses[1].final, "slot");
    assert.equal(data.courses[0].final, null);
});

test("words about time slots: days, before and after", () => {
    const picked = (expression) => [...build({ courses: [{ Course: "A", Enrollment: 1, "Time Slots": expression }] }).data.courses[0].slots];
    assert.deepEqual(picked("M"), [0]);
    assert.deepEqual(picked("TH || F"), [1]);
    assert.deepEqual(picked("before 9:30"), [0]);    // starts before
    assert.deepEqual(picked("after 10:15"), [1]);    // ends after
    assert.deepEqual(picked("after 10:00"), [0, 1]);
    assert.deepEqual(picked("!before 9:30 && !M"), [1]);
    assert.deepEqual(picked("Long || TTH14"), [0, 1]);
});

test("a word that fits nothing is reported, and so is an expression that picks nothing", () => {
    assert.deepEqual(build({ rules: [{ Rule: "No overlap", Courses: "A-1 || A-3 || Dropped" }] }).warnings,
        ["Ignored: Dropped", 'rules row 2, Courses: no course is called or labeled "A-3", "Dropped"']);
    assert.deepEqual(build({ rules: [{ Rule: "Minimize", Rooms: "Lab && !Nook", Priority: 1 }] }).warnings.slice(1),
        ['rules row 2, Rooms: "Lab && !Nook" picks no room']);
    assert.deepEqual(build({ rules: [{ Rule: "Minimize", "Time Slots": "F && after 20:00", Priority: 1 }] }).warnings.slice(1),
        ['rules row 2, Time Slots: "F && after 20:00" picks no time slot']);
    assert.throws(() => build({ rules: [{ Rule: "Minimize", Rooms: "Lab &&", Priority: 1 }] }), /rules row 2, Rooms: cannot read "Lab &&"/);
});

test("the instructors table gives labels to the people in the courses table", () => {
    const { data, warnings } = build({
        instructors: [{ Instructor: "bo", Labels: "Teaching; Part time" }, { Instructor: "Zed", Labels: "Teaching" }],
        rules: [{ Rule: "Minimize teaching days over", Instructors: "!Teaching", Value: 2, Priority: 1 }],
    });
    assert.deepEqual(data.instructors[1].labels, ["Teaching", "Part time"]);
    assert.deepEqual(data.rules[0].instructors, [0]);
    assert.deepEqual(warnings.slice(1), ['instructors: "Zed" teaches no course in the courses table']);
});

test("a rule row", () => {
    const { data } = build({ rules: [
        { Rule: " minimize  Minutes after", Courses: "Core", Value: 17 / 24, Priority: 3, Tolerance: 0.05, Note: "evenings" },
        { Rule: "Travel time", Rooms: "Den", With: "Nook", Value: 60, Off: "x" },
        { Rule: "" },
    ] });
    assert.deepEqual(data.rules[0], { row: 2, type: "minimize minutes after", text: "minimize  Minutes after | Core | 17:00",
        courses: [0], instructors: null, rooms: null, slots: null, with: null, value: 1020, limit: null, priority: 3, tolerance: 0.05, off: false, note: "evenings" });
    assert.deepEqual([data.rules[1].rooms, data.rules[1].with, data.rules[1].off, data.rules[1].value], [[0], [1], true, 60]);
    assert.equal(data.rules.length, 2);
});

test("problems in the tables are reported", () => {
    assert.throws(() => build({ rooms: [] }), /Missing or empty table: rooms/);
    assert.throws(() => build({ rules: [{ Rule: "Minimise" }] }), /rules row 2: there is no rule called "Minimise"/);
    assert.throws(() => build({ rules: [{ Rule: "No overlap" }] }), /rules row 2: "No overlap" needs something in Courses/);
    assert.throws(() => build({ rules: [{ Rule: "At most", Courses: "A-1" }] }), /"At most" needs something in Limit/);
    assert.throws(() => build({ rooms: [{ Room: "Den", Capacity: 30 }, { Room: "den", Capacity: 10 }] }), /Room "den" is listed twice/);
    assert.throws(() => build({ rooms: [{ Room: "Den", Capacity: "big" }] }), /Den: "capacity" must be a number/);
    assert.throws(() => build({ "time slots": [{ Slot: "S", Days: "MX", Start: "9:00", End: "9:50" }] }), /S: Days must be made of M, T, W, TH and F, not "MX"/);
    assert.throws(() => build({ "time slots": [{ Slot: "S", Days: "M", Start: "9:00", End: "8:50" }] }), /S: End must be later than Start/);
    assert.throws(() => build({ "time slots": [{ Slot: "S", Days: "M", Start: "9:00", End: "9:50", Final: "Monday" }] }), /S: Final must look like/);
});

test("the schedule tab: the previous result and its locks", () => {
    const schedule = [{ Course: "A-9", "Original Course": "A-1", Room: "Den", Slot: "MW9", Days: "MW", Lock: "x", "Change Weight": 3 },
        { Course: "A-2", Room: "Gone", Slot: "TTH14" }, { Course: "Old", Room: "Den", Slot: "MW9" }];
    assert.deepEqual(build({ schedule }).data.previous, [
        { c: 0, r: 0, t: 0, lock: true, weight: 3, published: "A-9", where: "Den, MW9" },
        { c: 1, r: -1, t: 1, lock: false, weight: 1, published: "A-2", where: "Gone, TTH14" },
    ]);
    const locked = (cells) => () => build({ schedule: [{ Course: "A-1", Room: "Den", Slot: "MW9", Lock: "x", ...cells }] });
    assert.throws(locked({ Room: "Gone" }), /"A-1" is locked in room "Gone", which is not in the rooms table/);
    assert.throws(locked({ Slot: "Gone" }), /"A-1" is locked in time slot "Gone"/);
    assert.throws(locked({ Days: "TTH" }), /which was on TTH and is now on MW/);
    assert.deepEqual(build({ schedule: [{ Course: "Old", Room: "Den", Slot: "MW9", Lock: "x" }] }).warnings.slice(1),
        ['schedule: the locked course "Old" is not in the courses table (row ignored)']);
});

test("more classes than places for them, and a final exam with no exam period, are reported", () => {
    const crowd = (Enrollment, n) => Array.from({ length: n }, (_, k) => ({ Course: `Big-${Enrollment}-${k + 1}`, Instructors: "Ada", Enrollment, Rooms: "Lecture", "Time Slots": "Long" }));
    // One Long slot and two Lecture rooms, of 30 and 12 seats: two places, one of them with 20 seats or more.
    assert.deepEqual(build({ courses: [...crowd(20, 2), ...crowd(10, 1)] }).warnings,
        ["courses: 2 courses with 20 or more students (Big-20-1, Big-20-2) have the same Rooms and Time Slots, which give only 1 places that big (a place is a room at a time slot)"]);
    assert.deepEqual(build({ courses: [...crowd(20, 1), ...crowd(10, 1)] }).warnings, []);
    assert.deepEqual(build({ courses: [...crowd(10, 5)] }).warnings.map((warning) => warning.slice(0, 83)),
        ["courses: 5 courses with 10 or more students (Big-10-1, Big-10-2, Big-10-3 and 2 mor"]);

    assert.deepEqual(build({ courses: [{ Course: "A-2", Instructors: "Bo", Enrollment: 20, Final: "x", "Time Slots": "MW9" }] }).warnings,
        ["courses: A-2 has a final exam, but none of its time slots has an exam period (Final in the time slots table)"]);
});
