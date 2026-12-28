// The scheduling model on small hand-built cases with known answers.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import loadHighs from "highs";
import { buildData } from "../src/scheduling-inputs.js";
import { solveSchedule } from "../src/scheduling-solve.js";
import { RULES, constraints, objectives, renumbering } from "../rules/scheduling.js";

const highs = await loadHighs();

// Rows are written with the column names of the spreadsheet; the reader lower-cases them.
const lower = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value])));
const course = (Course, Instructors, Enrollment, cells = {}) => ({ Course, Instructors, Enrollment, ...cells });
const room = (Room, Capacity, cells = {}) => ({ Room, Capacity, ...cells });
const slot = (Slot, Days, Start, End, cells = {}) => ({ Slot, Days, Start, End, ...cells });
const rule = (Rule, cells = {}) => ({ Rule, ...cells });

// Returns { where: { course: "room slot" }, goals: [value], warnings, rows }
function solve({ courses, rooms, slots, rules = [], instructors = [], schedule = [] }, options) {
    const { data, warnings } = buildData({
        courses: lower(courses), rooms: lower(rooms), "time slots": lower(slots), rules: lower(rules),
        instructors: lower(instructors), schedule: lower(schedule),
    }, RULES);
    const { rows, goals, stages } = solveSchedule(highs, data, constraints(data), objectives(data), () => {}, { ...options, renumber: renumbering(data) });
    return {
        where: Object.fromEntries(rows.map((row) => [row.Course, `${row.Room} ${row.Slot}`])),
        goals: goals.map((goal) => Math.round(goal.value * 1000) / 1000),
        warnings, rows, stages,
    };
}

// Three slots with the 15 minutes between them that one room or one instructor needs.
const MORNING = [slot("M9", "M", "9:00", "9:50"), slot("M10", "M", "10:05", "10:55"), slot("M11", "M", "11:10", "12:00")];

test("a course gets a room that its Rooms pick and that seats it", () => {
    const { where } = solve({
        courses: [course("Big", "Ada", 80, { Rooms: "Lecture" }), course("Small", "Bo", 20, { Rooms: "Lecture" }), course("Lab", "Cy", 20, { Rooms: "Lab && !Hall" })],
        rooms: [room("Hall", 100, { Labels: "Lecture; Lab" }), room("Den", 30, { Labels: "Lecture" }), room("Bench", 30, { Labels: "Lab" })],
        slots: [slot("M9", "M", "9:00", "9:50")],
    });
    assert.deepEqual(where, { Big: "Hall M9", Small: "Den M9", Lab: "Bench M9" });
});

test("a course gets a time slot that its Time Slots pick; a name works as well as a label", () => {
    const { where } = solve({
        courses: [course("A", "Ada", 10, { "Time Slots": "Short" }), course("B", "Bo", 10, { "Time Slots": "M10" })],
        rooms: [room("Den", 30)],
        slots: [slot("M9", "M", "9:00", "10:50", { Labels: "Long" }), slot("M10", "M", "10:00", "10:50", { Labels: "Short" }),
            slot("M11", "M", "11:05", "11:55", { Labels: "Short" })],
    });
    assert.deepEqual(where, { A: "Den M11", B: "Den M10" });
});

test("a room is used only in its Time Slots, and a slot only in its Rooms", () => {
    const { where } = solve({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10)],
        rooms: [room("Den", 30, { "Time Slots": "!M9" }), room("Nook", 30)],
        slots: [slot("M9", "M", "9:00", "9:50"), slot("M10", "M", "10:00", "10:50", { Rooms: "Den" })],
        rules: [rule("Maximize", { Rooms: "Nook", Priority: 1 })],  // only one class fits in Nook: at 9
    });
    assert.deepEqual(Object.values(where).sort(), ["Den M10", "Nook M9"]);
});

test("a course with nowhere to meet is reported", () => {
    assert.throws(() => solve({
        courses: [course("Big", "Ada", 80)], rooms: [room("Den", 30)], slots: MORNING,
    }), /Big has nowhere to meet\. Its Rooms pick 1 room\(s\), 0 of them with 80 seats or more/);
});

test("two classes in one room need 15 minutes between them", () => {
    const { where, goals } = solve({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10)],
        rooms: [room("Den", 30)],
        // M955 starts 5 minutes after M9 ends; M1005 starts 15 minutes after.
        slots: [slot("M9", "M", "9:00", "9:50"), slot("M955", "M", "9:55", "10:45"), slot("M1005", "M", "10:05", "10:55")],
        rules: [rule("Minimize", { "Time Slots": "after 10:50", Priority: 1 })],
    });
    assert.deepEqual(Object.values(where).sort(), ["Den M1005", "Den M9"]);
    assert.deepEqual(goals, [1]);
});

test("an instructor teaches one class at a time, whoever else teaches it too", () => {
    const { where } = solve({
        courses: [course("A", "Ada; Bo", 10), course("B", "Bo", 10, { "Time Slots": "M9" }), course("C", "Ada", 10, { "Time Slots": "M10" })],
        rooms: [room("Den", 30), room("Nook", 30), room("Attic", 30)],
        slots: MORNING,
    });
    assert.equal(where.A.split(" ")[1], "M11");
});

test("counting rules: days, before and after, instructors and rooms", () => {
    const week = [slot("M8", "M", "8:00", "8:50"), slot("T8", "T", "8:00", "8:50"), slot("T16", "T", "16:00", "16:50"), slot("TH12", "TH", "12:00", "12:50")];
    const { where, goals } = solve({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10), course("C", "Cy", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: week,
        rules: [
            rule("At most", { Courses: "A", "Time Slots": "M || TH", Limit: 0 }),                    // A is on Tuesday
            rule("Exactly", { Instructors: "Bo", "Time Slots": "before 9:00 && !T", Limit: 1 }),      // B is Monday at 8
            rule("At least", { Courses: "C", Rooms: "Nook", "Time Slots": "T", Limit: 1 }),           // C is in Nook on Tuesday
            rule("Minimize", { "Time Slots": "after 16:30", Priority: 1 }),                           // nobody at 16:00, so A and C share T8
            rule("Maximize", { Rooms: "Den", Priority: 2 }),
        ],
    });
    assert.deepEqual(where, { A: "Den T8", B: "Den M8", C: "Nook T8" });
    assert.deepEqual(goals, [0, 2]);
});

const slotsOf = (where) => Object.fromEntries(Object.entries(where).map(([name, place]) => [name, place.split(" ")[1]]));
const THREE_ROOMS = [room("Den", 30), room("Nook", 30), room("Attic", 30)];

test("No overlap, Same time and Same time of day", () => {
    const { where } = solve({
        courses: [course("Lec", "Ada", 10, { "Time Slots": "M" }), course("Lab", "Bo", 10, { "Time Slots": "T" }),
            course("Other", "Cy", 10, { "Time Slots": "M" }), course("Twin", "Di", 10, { "Time Slots": "M" })],
        rooms: THREE_ROOMS,
        slots: [slot("M9", "M", "9:00", "9:50"), slot("M10", "M", "10:05", "10:55"), slot("T9", "T", "9:00", "10:50"), slot("T13", "T", "13:00", "14:50")],
        rules: [
            rule("Same time of day", { Courses: "Lec", With: "Lab" }),  // only the Tuesday morning lab is at the lecture's time of day
            rule("No overlap", { Courses: "Lec || Other" }),
            rule("Same time", { Courses: "Other || Twin" }),
            rule("At most", { Courses: "Twin", "Time Slots": "M9", Limit: 0 }),
        ],
    });
    assert.deepEqual(slotsOf(where), { Lec: "M9", Lab: "T9", Other: "M10", Twin: "M10" });
});

test("a locked row of the schedule tab keeps its room and slot", () => {
    const inputs = {
        courses: [course("A", "Ada", 10), course("B", "Bo", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: MORNING,
        rules: [rule("Minimize", { "Time Slots": "after 10:00", Priority: 1 })],
        schedule: [{ Course: "A", Room: "Nook", Slot: "M11", Days: "M", Lock: "x" }, { Course: "B", Room: "Nook", Slot: "M10", Lock: "" }],
    };
    const { where, goals, rows } = solve(inputs);
    assert.deepEqual(where, { A: "Nook M11", B: where.B });
    assert.equal(where.B.split(" ")[1], "M9");
    assert.deepEqual(goals, [1]);
    assert.deepEqual(rows.map((row) => row.Lock), ["x", ""]);

    inputs.courses[0]["Time Slots"] = "M9";
    assert.throws(() => solve(inputs), /Locked: A can no longer meet in Nook at M11/);
});

test("Back to back: with and without the same room", () => {
    const inputs = (name) => ({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: [...MORNING.slice(0, 2), slot("M14", "M", "14:00", "14:50"), slot("T9", "T", "9:00", "9:50")],
        rules: [rule("At most", { Courses: "A", Rooms: "Nook", Limit: 0 }), rule(name, { Courses: "A || B", Priority: 1 }),
            rule("Maximize", { Rooms: "Nook", Priority: 2 })],
    });
    const same = solve(inputs("Back to back, same room"));
    assert.deepEqual(same.goals, [1, 0]);
    assert.deepEqual(Object.values(same.where).sort(), ["Den M10", "Den M9"]);
    const any = solve(inputs("Back to back"));
    assert.deepEqual(any.goals, [1, 1]);
    assert.deepEqual(Object.values(slotsOf(any.where)).sort(), ["M10", "M9"]);
    assert.equal(any.where.B.split(" ")[0], "Nook");
});

test("Minimize back to back keeps an instructor's classes apart", () => {
    const { where, goals } = solve({
        courses: [course("A", "Ada", 10), course("B", "Ada", 10), course("C", "Bo", 10)],
        rooms: [room("Den", 30)],
        slots: [slot("M9", "M", "9:00", "9:50"), slot("M10", "M", "10:05", "10:55"), slot("M14", "M", "14:00", "14:50")],
        rules: [rule("Minimize back to back", { Priority: 1 }), rule("Minimize", { Courses: "A || B", "Time Slots": "after 13:00", Priority: 2 })],
    });
    assert.deepEqual(goals, [0, 1]);
    assert.equal(where.C, "Den M10");
});

test("Minimize teaching days over counts the square of the days over", () => {
    const inputs = (rules) => ({
        courses: [course("A", "Ada", 10), course("B", "Ada", 10), course("C", "Ada", 10), course("D", "Bo", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: [...MORNING, slot("T9", "T", "9:00", "9:50"), slot("W9", "W", "9:00", "9:50")],
        rules: [rule("Minimize teaching days over", { Instructors: "Ada", Value: 1, Priority: 1 }), ...rules],
    });
    const free = solve(inputs([]));
    assert.deepEqual(free.goals, [0]);
    assert.deepEqual(Object.values(slotsOf(free.where)).slice(0, 3).sort(), ["M10", "M11", "M9"]);
    // Two days: 1 over. Three days: 2 over, which counts 4.
    assert.deepEqual(solve(inputs([rule("Exactly", { Courses: "B", "Time Slots": "T", Limit: 1 })])).goals, [1]);
    assert.deepEqual(solve(inputs([rule("Exactly", { Courses: "B", "Time Slots": "T", Limit: 1 }),
        rule("Exactly", { Courses: "C", "Time Slots": "W", Limit: 1 })])).goals, [4]);
    // With a Limit and no Priority, the goal is a requirement.
    const required = solve(inputs([rule("Minimize teaching days over", { Instructors: "Bo || Ada", Value: 1, Limit: 0 }),
        rule("Maximize", { Courses: "A", "Time Slots": "T || W", Priority: 0 })]));
    assert.deepEqual(new Set(Object.values(slotsOf(required.where)).slice(0, 3).map((name) => name[0])), new Set(["M"]));
});

test("Minimize early and late days", () => {
    const inputs = (bSlots) => ({
        courses: [course("A", "Ada", 10, { "Time Slots": "M8" }), course("B", "Ada; Bo", 10, { "Time Slots": bSlots })],
        rooms: [room("Den", 30)],
        slots: [slot("M8", "M", "8:00", "8:50"), slot("M16", "M", "16:00", "16:50"), slot("T16", "T", "16:00", "16:50")],
        rules: [rule("Minimize early and late days", { "Time Slots": "before 9:00", With: "after 15:30", Priority: 1 })],
    });
    const free = solve(inputs("M16 || T16"));
    assert.deepEqual(free.goals, [0]);
    assert.equal(free.where.B, "Den T16");
    assert.deepEqual(solve(inputs("M16")).goals, [1]);
});

test("Travel time between two groups of rooms", () => {
    const { where, goals } = solve({
        courses: [course("A", "Ada", 10, { Rooms: "West", "Time Slots": "M9" }), course("B", "Ada", 10, { Rooms: "East" }), course("C", "Bo", 10, { Rooms: "East" })],
        rooms: [room("Den", 30, { Labels: "West" }), room("Far", 30, { Labels: "East" })],
        slots: MORNING,  // 9:00-9:50, 10:05-10:55, 11:10-12:00
        rules: [rule("Travel time", { Rooms: "West", With: "East", Value: 60 }), rule("Minimize", { Courses: "B", "Time Slots": "after 11:00", Priority: 1 })],
    });
    assert.equal(where.B, "Far M11");  // 10:05 is less than an hour after 9:50
    assert.equal(where.C.split(" ")[0], "Far");  // the rule is about one person's classes, so C is free to be at 9:00 or 10:00
    assert.deepEqual(goals, [1]);
});

test("Minimize minutes after, Room fill", () => {
    const { where, goals } = solve({
        courses: [course("A", "Ada", 30)],
        rooms: [room("Hall", 100), room("Den", 40)],
        slots: [slot("MW16", "MW", "16:00", "17:15"), slot("M8", "M", "8:00", "8:50")],
        rules: [rule("Maximize", { "Time Slots": "MW16", Priority: 1 }), rule("Minimize minutes after", { Value: "17:00", Priority: 2 }),
            rule("Room fill", { Value: 0.75, Priority: 3 })],
    });
    assert.deepEqual(where, { A: "Den MW16" });
    assert.deepEqual(goals, [1, 30, 0]);  // 15 minutes on each of two days; 30 of 40 seats is the target
});

test("Minimize changes and Minimize time changes compare with the schedule tab", () => {
    const { where, goals } = solve({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10), course("New", "Cy", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: MORNING,
        rules: [rule("At most", { Courses: "A", Rooms: "Den", Limit: 0 }), rule("Minimize time changes", { Priority: 1 }),
            rule("Minimize changes", { Priority: 2 })],
        schedule: [{ Course: "A", Room: "Den", Slot: "M9" }, { Course: "B", Room: "Nook", Slot: "M10", "Change Weight": 5 }],
    });
    assert.equal(where.A, "Nook M9");
    assert.equal(where.B, "Nook M10");
    assert.deepEqual(goals, [1, 2]);  // the new course counts as changed; A changed room but not time
});

test("the Changed column says what moved since the schedule tab was written", () => {
    const inputs = {
        courses: [course("A", "Ada", 10), course("B", "Bo", 10, { "Time Slots": "M11" }), course("New", "Cy", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: MORNING,
    };
    const changed = (rows) => Object.fromEntries(rows.map((row) => [row.Course, row.Changed]));
    assert.deepEqual(changed(solve(inputs).rows), { A: "", B: "", New: "" });  // nothing to compare with
    const { rows } = solve({ ...inputs, schedule: [{ Course: "A", Room: "Nook", Slot: "M10", Lock: "x" }, { Course: "B", Room: "Nook", Slot: "M10" }] });
    assert.deepEqual(changed(rows), { A: "", B: "was Nook, M10", New: "new" });
    assert.deepEqual(rows.map((row) => row.Lock), ["x", "", ""]);
});

test("Renumber sections: section numbers run from the earliest class to the latest", () => {
    const at = (Slot) => ({ "Time Slots": Slot });
    const { rows } = solve({
        courses: [course("L-011", "Ada", 10, at("M11")), course("L-012", "Bo", 10, at("M9")), course("L-013", "Cy", 10, at("M10")),
            course("X-001", "Di", 10, at("M10")), course("X-002", "Ed", 10, at("M9")), course("L-010", "Flo", 10, at("M11"))],
        rooms: [room("Den", 30), room("Nook", 30), room("Loft", 30)],
        slots: MORNING,
        rules: [rule("Renumber sections", { Courses: "L-011 || L-012 || L-013 || X-*" })],
    });
    // Each course keeps its room and time; only the name it is published under changes. L and X are numbered separately.
    assert.deepEqual(rows.map((row) => `${row["Original Course"]} -> ${row.Course} ${row.Slot}`),
        ["L-011 -> L-013 M11", "L-012 -> L-011 M9", "L-013 -> L-012 M10", "X-001 -> X-002 M10", "X-002 -> X-001 M9", "L-010 -> L-010 M11"]);
});

test("Final exams: at most two in a day, none at the same time", () => {
    const { where, goals, rows } = solve({
        courses: [course("A", "Ada", 10, { Final: "x" }), course("B", "Bo", 10, { Final: "x" }), course("C", "Cy", 10, { Final: "x" }),
            course("Own", "Di", 10, { Final: "Friday 8:00 to 10:30" }), course("None", "Ed", 10)],
        rooms: [...THREE_ROOMS, room("Loft", 30), room("Shed", 30)],
        slots: [slot("M9", "M", "9:00", "9:50", { Final: "Mon 8:00-10:30" }), slot("M10", "M", "10:00", "10:50", { Final: "Mon 13:00-15:30" }),
            slot("M11", "M", "11:05", "11:55", { Final: "Mon 9:00-11:30" }), slot("T9", "T", "9:00", "9:50", { Final: "Tue 8:00-10:30" })],
        rules: [rule("Final exams", { Courses: "A || B || C || Own || None" }), rule("Minimize", { Courses: "A || B || C", "Time Slots": "T", Priority: 1 })],
    });
    assert.deepEqual(goals, [1]);  // all three on Monday would be three exams that day
    const monday = ["A", "B", "C"].map((name) => where[name].split(" ")[1]).filter((name) => name !== "T9").sort();
    assert.ok(monday.includes("M10"));  // the exams of M9 and M11 overlap
    const final = Object.fromEntries(rows.map((row) => [row.Course, row.Final]));
    assert.equal(final.Own, "Fri 8:00-10:30");
    assert.equal(final.None, "");
    assert.match(final.A, /^(Mon|Tue) /);
});

test("goals with the same Priority are added up; Tolerance lets a later goal push an earlier one back", () => {
    const inputs = (tolerance) => ({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10), course("C", "Cy", 10)],
        rooms: [room("Den", 30), room("Nook", 30)],
        slots: [slot("M9", "M", "9:00", "9:50"), slot("M10", "M", "10:05", "10:55")],
        rules: [rule("Minimize", { "Time Slots": "M10", Priority: 1, Tolerance: tolerance }),
            rule("Maximize", { Courses: "A", "Time Slots": "M10", Priority: 2 }), rule("Maximize", { Courses: "B", "Time Slots": "M10", Priority: 2 })],
    });
    const strict = solve(inputs(""));
    assert.deepEqual(strict.goals.slice(0, 1), [1]);
    assert.equal(strict.goals[1] + strict.goals[2], 1);
    assert.equal(strict.stages.length, 2);
    assert.deepEqual(solve(inputs(1)).goals, [2, 1, 1]);  // up to 100% worse: 2 classes at 10 instead of 1
});

test("with a time limit that is not reached, the result is the same", () => {
    const { where, stages } = solve({
        courses: [course("A", "Ada", 10), course("B", "Ada", 10)],
        rooms: [room("Den", 30)],
        slots: MORNING,
        rules: [rule("Minimize", { "Time Slots": "after 11:00", Priority: 1 }), rule("Maximize", { Courses: "A", "Time Slots": "M10", Priority: 2 })],
    }, { timeLimit: 60 });
    assert.deepEqual(where, { A: "Den M10", B: "Den M9" });
    assert.ok(stages.every((stage) => stage.optimal));
});

test("rules that cannot all hold are reported; a rule that is switched off is left out", () => {
    const inputs = (off) => ({
        courses: [course("A", "Ada", 10), course("B", "Bo", 10)],
        rooms: [room("Den", 30)],
        slots: [slot("M9", "M", "9:00", "9:50")],
        rules: [rule("At least", { "Time Slots": "M9", Limit: 2, Off: off })],
    });
    assert.throws(() => solve(inputs("")), /solver status 8/);
    assert.throws(() => solve(inputs("x")), /solver status 8/);  // one room, one slot, two courses
    assert.throws(() => solve({ ...inputs(""), rules: [rule("At least", { "Time Slots": "before 8:00", Limit: 1 })] }), /nothing can count toward this/);
});
