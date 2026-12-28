// Putting a schedule back into the workbook it came from.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import loadHighs from "highs";
import { readTables } from "../src/inputs.js";
import { tableNamed, buildData, COLUMNS } from "../src/scheduling-inputs.js";
import { solveSchedule, COLUMNS as SCHEDULE_COLUMNS } from "../src/scheduling-solve.js";
import { blankWorkbook, writeSchedule } from "../src/workbook.js";
import { RULES, constraints, objectives, renumbering } from "../rules/scheduling.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const highs = await loadHighs();

// The blank template with a few rows typed in: two courses that fit in one room, one after the other.
const TABLES = {
    courses: [{ Course: "A-001", Instructors: "Ada", Enrollment: 20 }, { Course: "B-001", Instructors: "Bo", Enrollment: 20 }],
    rooms: [{ Room: "Den", Capacity: 30 }],
    "time slots": [{ Slot: "M9", Days: "M", Start: "9:00", End: "9:50" }, { Slot: "M10", Days: "M", Start: "10:05", End: "10:55" }],
    rules: [{ Rule: "Minimize", Courses: "A-001", "Time Slots": "M9", Priority: 1 }],
};
const template = (rows = TABLES) => blankWorkbook(XLSX, COLUMNS, rows);

function solve(bytes) {
    const { data, warnings } = buildData(readTables(XLSX, [{ name: "book.xlsx", bytes }], tableNamed), RULES);
    const { rows } = solveSchedule(highs, data, constraints(data), objectives(data), () => {}, { renumber: renumbering(data) });
    return { rows, warnings };
}
const tab = (bytes) => XLSX.utils.sheet_to_json(XLSX.read(bytes, { type: "array" }).Sheets.schedule, { defval: "" });
const sheetXml = (bytes, name) => {
    const zip = XLSX.CFB.read(bytes, { type: "array" });
    return Buffer.from(zip.FileIndex[zip.FullPaths.findIndex((path) => path.endsWith(name))].content).toString();
};

test("the blank template has a tab for each table to fill in, and reads back without warnings", () => {
    assert.deepEqual(XLSX.read(template({}), { type: "array" }).SheetNames, ["courses", "rooms", "time slots", "instructors", "rules"]);
    assert.deepEqual(solve(template()).warnings, []);
});

test("a workbook without a schedule tab gets one, with the result and a highlight for changed rows", () => {
    const before = template();
    const { bytes, warnings } = writeSchedule(XLSX, before, solve(before).rows);
    assert.deepEqual(warnings, []);
    assert.deepEqual(Object.keys(tab(bytes)[0]), SCHEDULE_COLUMNS);
    assert.deepEqual(tab(bytes).map((row) => [row.Course, row.Room, row.Slot, row.Start, row.Changed]),
        [["A-001", "Den", "M10", "10:05", ""], ["B-001", "Den", "M9", "9:00", ""]]);
    assert.match(sheetXml(bytes, "satisfaculty-schedule.xml"), /<formula>\$L2&lt;&gt;""<\/formula>/);  // column L is Changed
    // The tabs that were there are untouched.
    assert.equal(sheetXml(bytes, "sheet1.xml"), sheetXml(before, "sheet1.xml"));
});

test("solving the written workbook again: locks hold, changes are marked, rows added by hand stay", () => {
    const first = writeSchedule(XLSX, template(), solve(template()).rows).bytes;
    // Staff lock B where it is, turn the rule around so that A wants to move, put the rows in another order,
    // and add a class of another department by hand.
    const book = XLSX.read(first, { type: "array" });
    const rows = XLSX.utils.sheet_to_json(book.Sheets.schedule, { defval: "" });
    rows.find((row) => row.Course === "B-001").Lock = "yes";
    const byHand = { Course: "ENVM-1", Room: "Den", Slot: "F8", "Change Weight": 2 };
    book.Sheets.schedule = XLSX.utils.json_to_sheet([rows[1], byHand, rows[0]], { header: [...SCHEDULE_COLUMNS, "Change Weight"] });
    book.Sheets.rules = XLSX.utils.json_to_sheet([{ Rule: "Minimize", Courses: "A-001", "Time Slots": "M10", Priority: 1 },
        { Rule: "At most", Courses: "B-001", "Time Slots": "M10", Limit: 0, Off: "x" }]);
    const edited = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));

    // B is locked at M9, which is where A would like to go: A cannot move, so nothing changes.
    const again = solve(edited);
    assert.deepEqual(again.rows.map((row) => [row.Course, row.Slot, row.Lock, row.Changed]), [["A-001", "M10", "", ""], ["B-001", "M9", "x", ""]]);
    const second = writeSchedule(XLSX, edited, again.rows);
    assert.deepEqual(second.warnings, ["Rows of the schedule tab that are not courses in the courses table were left as they are: ENVM-1"]);
    assert.deepEqual(tab(second.bytes).map((row) => [row.Course, row.Slot, row.Lock, row["Change Weight"]]),
        [["B-001", "M9", "yes", ""], ["ENVM-1", "F8", "", 2], ["A-001", "M10", "", ""]]);  // order, the mark typed and the extra column stay

    // Unlocked, with a rule that keeps B out of M10 gone and A wanting M9: the two swap, and both rows say so.
    const unlocked = XLSX.read(second.bytes, { type: "array" });
    const now = XLSX.utils.sheet_to_json(unlocked.Sheets.schedule, { defval: "" });
    now[0].Lock = "";
    unlocked.Sheets.schedule = XLSX.utils.json_to_sheet(now, { header: [...SCHEDULE_COLUMNS, "Change Weight"] });
    const third = new Uint8Array(XLSX.write(unlocked, { type: "array", bookType: "xlsx" }));
    const swapped = writeSchedule(XLSX, third, solve(third).rows);
    assert.deepEqual(tab(swapped.bytes).map((row) => [row.Course, row.Slot, row.Start, row.Changed]),
        [["B-001", "M10", "10:05", "was Den, M9"], ["ENVM-1", "F8", "", ""], ["A-001", "M9", "9:00", "was Den, M10"]]);
});

test("a course added to the courses table gets a row at the bottom, marked new; formatting stays", () => {
    const first = writeSchedule(XLSX, template(), solve(template()).rows).bytes;
    const more = { ...TABLES, courses: [...TABLES.courses, { Course: "C-001", Instructors: "Cy", Enrollment: 5 }],
        "time slots": [...TABLES["time slots"], { Slot: "M11", Days: "M", Start: "11:10", End: "12:00" }] };
    // The same workbook with the new input rows, and the schedule tab with both of its rows locked.
    const book = XLSX.read(template(more), { type: "array" });
    const locked = tab(first).map((row) => ({ ...row, Lock: "x" }));
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(locked, { header: SCHEDULE_COLUMNS }), "schedule");
    const edited = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
    const { rows } = solve(edited);
    const { bytes } = writeSchedule(XLSX, edited, rows);
    assert.deepEqual(tab(bytes).map((row) => [row.Course, row.Changed]), [["A-001", ""], ["B-001", ""], ["C-001", "new"]]);
    // Rows that did not change keep their XML exactly.
    const row2 = (xml) => /<row r="2".*?<\/row>/s.exec(xml)[0];
    assert.equal(row2(sheetXml(bytes, "sheet6.xml")), row2(sheetXml(edited, "sheet6.xml")));
});

test("Changed in the workbook compares with the tab as it was in the file, whatever the rows say", () => {
    const first = writeSchedule(XLSX, template(), solve(template()).rows).bytes;
    // As after several solves on the page: the rows carry what the last solve changed.
    const rows = solve(first).rows.map((row) => ({ ...row, Changed: "was somewhere else" }));
    rows[1] = { ...rows[1], Slot: "M11" };
    assert.deepEqual(tab(writeSchedule(XLSX, first, rows).bytes).map((row) => [row.Course, row.Slot, row.Changed]),
        [["A-001", "M10", ""], ["B-001", "M11", "was Den, M9"]]);
});
