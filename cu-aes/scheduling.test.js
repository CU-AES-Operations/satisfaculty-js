// Tests for the converter from the Python satisfaculty files, on made-up files.   Run with: npm test
// These live in this folder so that removing cu-aes/ removes them too.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { convertPythonTables, readFinalExamMapping } from "./scheduling.js";
import { readTables } from "../src/inputs.js";
import { tableNamed, buildData, COLUMNS } from "../src/scheduling-inputs.js";
import { blankWorkbook } from "../src/workbook.js";
import { RULES } from "../rules/scheduling.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const csv = (name, lines) => ({ name, bytes: Buffer.from(lines.join("\n") + "\n") });

const FILES = [
    csv("generated_courses.csv", [
        "Course,Instructor,Enrollment,Room Type,Slot Type,Ignore,Force Room,Force Time Slot,Note,Locked,Has Final,Final Exam Slot Override",
        "ASEN-1000-001,Ada; Bo,90,Lecture,75x2,,,,first note,1,1,",
        "ASEN-1000-011,Bo,30,Lab,110x1,,BLDG 141,T-1300-Lab,,,,",
        "ASEN-2000-001,Cy,40,Lecture,75x2,TRUE,,,,,1,COMMON-1",
        "ASEN-3000-001,Di,40,Lecture,75x2,,BLDG 141,,,,,",
    ]),
    csv("generated_rooms.csv", [
        "Room,Capacity,Room Type,Time Slots",
        "BLDG 120,200,Lecture,",
        "BLDG 141,100,Lab; Lecture,TTH-0830; T-1300-Lab",
    ]),
    csv("generated_time_slots.csv", [
        "Slot,Days,Start,End,Slot Type",
        "TTH-0830,TTH,8:30,9:45,75x2",
        "MW-1710,MW,17:10,18:25,75x2",
        "T-1300-Lab,T,13:00,14:50,110x1",
    ]),
    csv("schedule.csv", [
        "Course,Original Course,Room,Slot,Days,Start,End,Instructor,Enrollment,Note",
        "ASEN-1000-001,ASEN-1000-001,BLDG 120,TTH-0830,TTH,8:30,9:45,Ada; Bo,90,",
        "ASEN-1000-012,ASEN-1000-011,BLDG 141,T-1300-Lab,T,13:00,14:50,Bo,30,",
    ]),
];
const MAPPING = Buffer.from([
    "# The registrar's table for some semester.",
    "Meeting Group,Class Start,Final Slot,Final Day,Final Start,Final End",
    "TTH,08:30,THU-1930,Thursday,19:30,22:00",
    "M or MW Evening,,MON-1930,Monday,19:30,22:00",
    ",,COMMON-1,Saturday,07:30,10:00",
].join("\n"));

test("the Python package's files become the standard tables", () => {
    const { tables, warnings } = convertPythonTables(readTables(XLSX, FILES, tableNamed), readFinalExamMapping(XLSX, MAPPING));
    assert.deepEqual(warnings, []);
    assert.deepEqual(tables.courses, [
        { Course: "ASEN-1000-001", Instructors: "Ada; Bo", Enrollment: 90, Labels: "", Rooms: "Lecture", "Time Slots": "75x2", Final: "x", Ignore: "", Note: "first note" },
        { Course: "ASEN-1000-011", Instructors: "Bo", Enrollment: 30, Labels: "", Rooms: "BLDG 141", "Time Slots": "T-1300-Lab", Final: "", Ignore: "", Note: "" },
        { Course: "ASEN-2000-001", Instructors: "Cy", Enrollment: 40, Labels: "", Rooms: "Lecture", "Time Slots": "75x2", Final: "Sat 7:30-10:00", Ignore: "x", Note: "" },
        { Course: "ASEN-3000-001", Instructors: "Di", Enrollment: 40, Labels: "", Rooms: "BLDG 141", "Time Slots": "75x2", Final: "", Ignore: "", Note: "" },
    ]);
    assert.deepEqual(tables.rooms[1], { Room: "BLDG 141", Capacity: 100, Labels: "Lab; Lecture", "Time Slots": "TTH-0830 || T-1300-Lab" });
    assert.deepEqual(tables["time slots"].map((slot) => [slot.Slot, slot.Start, slot.Labels, slot.Final]), [
        ["TTH-0830", "8:30", "75x2", "Thu 19:30-22:00"],
        ["MW-1710", "17:10", "75x2", "Mon 19:30-22:00"],   // an evening class
        ["T-1300-Lab", "13:00", "110x1", ""],               // the registrar's table has no 13:00 start
    ]);
    assert.deepEqual(tables.schedule, [
        { Course: "ASEN-1000-001", "Original Course": "ASEN-1000-001", Room: "BLDG 120", Slot: "TTH-0830", Days: "TTH", Lock: "x" },
        { Course: "ASEN-1000-012", "Original Course": "ASEN-1000-011", Room: "BLDG 141", Slot: "T-1300-Lab", Days: "T", Lock: "" },
    ]);

    // The converted tables, written out as a workbook, are read as the standard format.
    const workbook = blankWorkbook(XLSX, { ...COLUMNS, schedule: ["Course", "Original Course", "Room", "Slot", "Days", "Lock"] }, tables);
    const { data } = buildData(readTables(XLSX, [{ name: "converted.xlsx", bytes: workbook }], tableNamed), RULES);
    assert.deepEqual(data.courses.map((course) => [course.name, [...course.rooms], [...course.slots]]), [
        ["ASEN-1000-001", [0, 1], [0, 1]], ["ASEN-1000-011", [1], [2]], ["ASEN-3000-001", [1], [0, 1]],
    ]);
    assert.deepEqual([...data.rooms[1].slots], [0, 2]);
    assert.deepEqual(data.previous.map((was) => [was.c, was.r, was.t, was.lock]), [[0, 0, 0, true], [1, 1, 2, false]]);
});

test("a forced room or slot that the Python package would have refused is reported", () => {
    const tables = readTables(XLSX, FILES, tableNamed);
    tables.courses[1]["force room"] = "BLDG 120";
    tables.courses[1]["force time slot"] = "TTH-0830";
    assert.deepEqual(convertPythonTables(tables).warnings, [  // with no registrar's table, the override is unknown too
        "ASEN-1000-011: Force Room BLDG 120 is not a Lab room",
        "ASEN-1000-011: Force Time Slot TTH-0830 is not a 110x1 slot",
        "ASEN-2000-001: unknown Final Exam Slot Override COMMON-1",
    ]);
});
