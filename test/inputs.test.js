// Reading the standard input tables.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readTables, buildData } from "../src/inputs.js";
import { toCSV } from "../src/solve.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const csvFile = (name, text) => ({ name, bytes: Buffer.from(text) });

// Rows as readTables returns them: column names lower-cased.
const tables = (more = {}) => ({
    faculty: [{ name: "Ann", "min tc": 0, "max tc": 2, "max fall": 0, "max spring": 0 }, { name: "Bob", "min tc": 0, "max tc": 0 }],
    courses: [
        { course: "Fall A", "min tc": 1, "max tc": 1, "tc per split": 0.333333, "max tc per faculty": 0.333333333, semester: "Fall" },
        { course: "Spring B", "min tc": 0, "max tc": 1, "tc per split": 1, "max tc per faculty": 1, semester: "spring" },
    ],
    preferences: [{ faculty: "Ann", course: "Fall A", rank: 2 }],
    ...more,
});

test("tables become model data", () => {
    const { data, warnings } = buildData(tables());
    assert.deepEqual(warnings, []);
    assert.deepEqual(data.faculty[0], { name: "Ann", minTC: 0, maxTC: 2, maxSemesterTC: { Fall: 0, Spring: 0 }, preferences: { "Fall A": 2 } });
    assert.deepEqual(data.courses[1].semesters, ["Spring"]);
    assert.deepEqual([data.forced, data.banned, data.limits, data.locked], [[], [], [], []]);
});

test("someone whose semester caps leave no room for their Min TC is reported", () => {
    const faculty = [{ name: "Ann", "min tc": 1, "max tc": 2, "max fall": 0, "max spring": 0 }, { name: "Bob", "min tc": 1, "max tc": 1, "max fall": 0, "max spring": "" }];
    assert.deepEqual(buildData(tables({ faculty })).warnings, ["Ann has a Min TC of 1, but their Max Fall and Max Spring allow only 0"]);
});

// DEPRECATED 2026-12-18: delete this test with the Unavailable column, after 2027-01-18.
test("the deprecated Unavailable column is read as caps of 0, with a warning", () => {
    const faculty = [{ name: "Ann", "min tc": 0, "max tc": 2, unavailable: "Fall", "max fall": 2, "max spring": 2 }, { name: "Bob", "min tc": 0, "max tc": 0, unavailable: "Fall and Spring" }];
    const { data, warnings } = buildData(tables({ faculty }));
    assert.deepEqual(data.faculty.map((f) => f.maxSemesterTC), [{ Fall: 0, Spring: 2 }, { Fall: 0, Spring: 0 }]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /"Unavailable" column of the faculty table is deprecated/);
    faculty.forEach((row) => { row.unavailable = ""; });  // a column with nothing in it is not worth a warning
    assert.deepEqual(buildData(tables({ faculty })).warnings, []);
});

test("TC typed as 0.333333 is read as exactly one third", () => {
    const { data } = buildData(tables());
    assert.equal(data.courses[0].tcPerSection, 1 / 3);
    assert.equal(data.courses[0].maxTCPerFaculty, 1 / 3);
});

test("the semester comes from the Semester column, not the course name", () => {
    const t = tables();
    t.courses = [{ course: "Fall Preview", "min tc": 1, "max tc": 1, "tc per split": 1, "max tc per faculty": 1, semester: "Fall and Spring" }];
    t.preferences = [{ faculty: "Ann", course: "Fall Preview", rank: 1 }];
    assert.deepEqual(buildData(t).data.courses[0].semesters, ["Fall", "Spring"]);
    delete t.courses[0].semester;
    assert.throws(() => buildData(t), /The courses table needs a "Semester" column/);
});

test("rows naming an unknown person or course are ignored with a warning", () => {
    const { data, warnings } = buildData(tables({
        preferences: [{ faculty: "Ann", course: "Fall Z", rank: 1 }, { faculty: "Zed", course: "Fall A", rank: 1 }],
        forced: [{ faculty: "Ann", course: "Fall Z", sections: 1 }, { faculty: "Ann", course: "Fall A", sections: 2 }],
        banned: [{ faculty: "Zed", course: "Fall A" }],
    }));
    assert.equal(warnings.length, 4);
    assert.deepEqual(data.faculty[0].preferences, {});
    assert.deepEqual(data.forced, [{ faculty: "Ann", course: "Fall A", sections: 2 }]);
    assert.deepEqual(data.banned, []);
});

test("a person can have their own cap on each semester", () => {
    const t = tables();
    t.faculty[1]["max fall"] = 2;
    assert.deepEqual(buildData(t).data.faculty[1].maxSemesterTC, { Fall: 2, Spring: Infinity });
    t.faculty[1]["max spring"] = "two";
    assert.throws(() => buildData(t), /Bob: "max spring" must be a number/);
});

test("limits use words for the operator", () => {
    const { data } = buildData(tables({ limits: [{ type: "Offering", courses: "Fall A; Spring B", operator: "At most", limit: 1 }] }));
    assert.deepEqual(data.limits, [{ type: "offering", faculty: "", courses: ["Fall A", "Spring B"], operator: "<=", limit: 1 }]);
});

test("an individual limit names the person it is about", () => {
    const limit = (more) => tables({ limits: [{ type: "Individual", faculty: "Ann", courses: "Fall A", operator: "at most", limit: 1, ...more }] });
    assert.deepEqual(buildData(limit()).data.limits, [{ type: "individual", faculty: "Ann", courses: ["Fall A"], operator: "<=", limit: 1 }]);
    assert.throws(() => buildData(limit({ faculty: "" })), /unknown faculty "" for an Individual limit/);
    assert.throws(() => buildData(limit({ faculty: "Zed" })), /unknown faculty "Zed" for an Individual limit/);
    assert.throws(() => buildData(limit({ type: "Teaching" })), /only an Individual or Preps limit names a faculty member \("Ann"\)/);
});

test("a preps limit names the person it is about", () => {
    const limit = (more) => tables({ limits: [{ type: "Preps", faculty: "Ann", courses: "Fall A; Spring B", operator: "at most", limit: 1, ...more }] });
    assert.deepEqual(buildData(limit()).data.limits, [{ type: "preps", faculty: "Ann", courses: ["Fall A", "Spring B"], operator: "<=", limit: 1 }]);
    assert.throws(() => buildData(limit({ faculty: "" })), /unknown faculty "" for a Preps limit/);
    assert.throws(() => buildData(limit({ type: "Prep" })), /Type must be Offering, Teaching, Individual, or Preps, not "Prep"/);
});

test("problems that make the inputs unusable are errors", () => {
    assert.throws(() => buildData({ faculty: tables().faculty, courses: tables().courses }), /Missing or empty table: preferences/);
    assert.throws(() => buildData(tables({ faculty: [{ name: "Ann", "max tc": 1 }] })), /The faculty table needs a "Min TC" column/);
    assert.throws(() => buildData(tables({ faculty: [{ name: "Ann", "min tc": 1 }] })), /The faculty table needs a "Max TC" column/);
    assert.throws(() => buildData(tables({ limits: [{ type: "Offering", courses: "Fall A", operator: "<", limit: 1 }] })), /Operator must be/);
    assert.throws(() => buildData(tables({ limits: [{ type: "Other", courses: "Fall A", operator: "exactly", limit: 1 }] })), /Type must be/);
    assert.throws(() => buildData(tables({ limits: [{ type: "Offering", courses: "Fall Z", operator: "exactly", limit: 1 }] })), /unknown course "Fall Z"/);
    assert.throws(() => buildData(tables({ preferences: [{ faculty: "Ann", course: "Fall A", rank: 0 }] })), /preferences: Ann: "rank" must be 1 or more/);
    const t = tables();
    t.faculty[0]["min tc"] = "lots";
    assert.throws(() => buildData(t), /Ann: "min tc" must be a number/);
});

test("a table is recognized by its file name, ignoring capitals and extra columns", () => {
    const read = readTables(XLSX, [
        csvFile("Faculty.csv", "Name , MIN TC,Max TC,Notes\nAnn,1,2,hello\n"),
        csvFile("faculty_preferences.csv", "Faculty,Course,Rank\nAnn,Fall A,1\n"),
        csvFile("something else.csv", "x,y\n1,2\n"),
    ]);
    assert.deepEqual(Object.keys(read).sort(), ["faculty", "preferences"]);
    assert.deepEqual(read.faculty, [{ name: "Ann", "min tc": 1, "max tc": 2, notes: "hello" }]);
});

test("in a workbook with several tabs, a tab that is not a table is ignored whatever the file is called", () => {
    const book = XLSX.utils.book_new();
    const tab = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
    tab("faculty", [["Name", "Min TC", "Max TC"], ["Ann", 1, 2]]);
    tab("policy notes", [["Something staff wrote down"], ["It is not a table"]]);
    tab("assignments", [["Course", "Faculty", "Sections", "Lock"], ["Fall A", "Ann", 1, ""]]);
    const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
    const read = readTables(XLSX, [{ name: "Teaching-Assignments.xlsx", bytes }]);
    assert.deepEqual(Object.keys(read).sort(), ["assignments", "faculty"]);
    assert.equal(read.assignments[0].course, "Fall A");
});

test("accented names in a csv file are read correctly", () => {
    const read = readTables(XLSX, [csvFile("faculty.csv", "Name,Min TC,Max TC\nJosé Núñez,1,2\n")]);
    assert.deepEqual(read.faculty, [{ name: "José Núñez", "min tc": 1, "max tc": 2 }]);
});

test("the same table twice is an error", () => {
    assert.throws(() => readTables(XLSX, [csvFile("courses.csv", "Course\nA\n"), csvFile("courses 2.csv", "Course\nB\n")]), /"courses" table twice/);
});

test("a downloaded result with marks in its Lock column gives the locked rows", () => {
    const result = toCSV([
        { course: "Fall A", faculty: "Ann", sections: 3, tc: 1, rank: 2, lock: "" },
        { course: "Spring B", faculty: "", sections: 0, tc: 0, rank: "", lock: "" },
    ]);
    const mark = (csv, row) => csv.split("\n").map((line, i) => (i === row ? line + "x" : line)).join("\n");
    const locked = (csv) => buildData({ ...tables(), ...readTables(XLSX, [csvFile("assignments (1).csv", csv)]) }).data.locked;
    assert.deepEqual(locked(result), []);
    assert.deepEqual(locked(mark(result, 1)), [{ faculty: "Ann", course: "Fall A", sections: 3 }]);
    assert.deepEqual(locked(mark(result, 2)), [{ faculty: "", course: "Spring B", sections: 0 }]);  // an untaught course
});

test("a locked row naming an unknown person or course is ignored with a warning", () => {
    const { data, warnings } = buildData(tables({ assignments: [
        { course: "Fall A", faculty: "Zed", sections: 1, lock: "x" },
        { course: "Fall Z", faculty: "", sections: 0, lock: "x" },
        { course: "Fall Z", faculty: "Zed", sections: 1, lock: "" },  // not locked: not looked at
    ] }));
    assert.deepEqual(data.locked, []);
    assert.deepEqual(warnings, ['assignments: unknown faculty "Zed" (row ignored)', 'assignments: unknown course "Fall Z" (row ignored)']);
});
