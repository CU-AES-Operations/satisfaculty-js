// Tests for the CU AES staff-file reader, on made-up files.   Run with: npm test
// These live in this folder so that removing cu-aes/ removes them too.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import loadHighs from "highs";
import { readCuAesTables } from "./inputs.js";
import { buildData } from "../src/inputs.js";
import { solveAssignment } from "../src/solve.js";
import { constraints, objectives } from "../rules/assignment.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const csv = (name, rows) => ({
    name,
    bytes: Buffer.from(rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n"),
});

const SURVEY_COLUMNS = ["ResponseId", "RecordedDate", "Q Name", "Q Sabbatical/DTL",
    "Q1 _1", "Q2_1", "Q12", "Q3_1", "Q23", "Q4_1", "Q34 ", "Q5_1", "Q45", "Q73_1", "Q31", "Q81_1", "Q84", "Q82_1", "Q32"];
// answers: { column: value }; everything else is blank
const response = (answers) => SURVEY_COLUMNS.map((column) => answers[column] ?? "");
const TIE = "I am equally happy";

const survey = csv("Faculty Pref for AY 27-28_November 19, 2026.csv", [
    SURVEY_COLUMNS,
    SURVEY_COLUMNS.map((column) => "Question text for " + column),   // Qualtrics adds two extra heading rows
    SURVEY_COLUMNS.map((column) => `{"ImportId":"${column}"}`),
    // Ann's later response comes first in the file; it must still win.
    response({
        "RecordedDate": "11/19/2026 07:05", "Q Name": "ADAMS, ANN",
        "Q Sabbatical/DTL": "I will be unavailable for the Spring 2028 Semester",
        "Q1 _1": "Fall - ASEN 1000: Alpha (180 cap; 2 sections)",
        "Q2_1": "Spring - ASEN 2000: Beta (30 cap)", "Q12": TIE,
        "Q4_1": "Fall - ASEN 3000: Gamma", "Q34 ": TIE,              // #3 is blank: tie reaches up to #2
        "Q5_1": "Fall and Spring - ASEN 4018/4028: Senior Projects (Tech Support) (8 people)",
        "Q73_1": "Fall - Not Listed - please list specific course number in comments",
    }),
    response({ "RecordedDate": "11/01/2026 09:00", "Q Name": "ADAMS, ANN", "Q1 _1": "Spring - ASEN 2000: Beta (30 cap)" }),
    response({
        "RecordedDate": "11/02/2026 10:00", "Q Name": "BAKER, BOB",
        "Q Sabbatical/DTL": "I will be unavailable for the Fall 2027 Semester,I will be unavailable for the Spring 2028 Semester",
        "Q1 _1": "Spring - ASEN 2000: Beta (30 cap)", "Q2_1": "Spring - ASEN 2000: Beta (30 cap)",
    }),
    response({ "RecordedDate": "11/03/2026 10:00", "Q Name": "DOE, DEE", "Q1 _1": "Fall - ASEN 1000: Alpha" }),
]);
const faculty = csv("faculty list wTCs.csv", [
    ["Name", "uGrad TC", "Grad TC", "Total TC", "", "NOTES"],
    ["ADAMS, ANN", 1, 1, 2, "", ""], ["BAKER, BOB", 2, 0, 2, "", ""], ["CRUMB, CY", 1, 0, 1, "", "new"],
]);
const courses = csv("courses.csv", [
    ["Course", "Min TC", "Max TC", "TC Per Split", "Max TC per Faculty", "Notes"],
    ["Fall - ASEN 1000: Alpha", 1, 1, 1, 1, ""],
    ["Spring - ASEN 2000: Beta", 1, 1, 1, 1, ""],
    ["Fall - ASEN 3000 Gamma", 0, 1, 1, 1, ""],
    ["Fall and Spring - ASEN 4018/4028: Senior Projects (Course Director)", 0, 1, 1, 1, ""],
    ["Fall and Spring - ASEN 4018/4028: Senior Projects (Tech Support)", 0, 1, 1, 1, ""],
    ["Summer: ASEN 2000: Beta", 0, 1, 1, 1, ""],
]);
const forcings = csv("forcings.csv", [["Faculty", "Course", "Sections", "Notes"], ["CRUMB, CY", "Fall - ASEN 3000: Gamma (75 cap)", 1, ""]]);
const limits = csv("limits.csv", [["Type", "Courses", "Operator", "Limit"], ["Offering", "Fall - ASEN 1000: Alpha; Spring - ASEN 2000: Beta", "at least", 1]]);
const read = (...files) => readCuAesTables(XLSX, files);
const all = read(survey, faculty, courses, forcings, limits);

test("uGrad TC is both the minimum and the maximum", () => {
    assert.deepEqual(all.tables.faculty.map((f) => [f.name, f["min tc"], f["max tc"]]), [["ADAMS, ANN", "1", "1"], ["BAKER, BOB", "2", "2"], ["CRUMB, CY", "1", "1"]]);
});

test("Min TC and Max TC columns are used when the faculty file has them", () => {
    const withRange = csv("faculty.csv", [["Name", "uGrad TC", "Min TC", "Max TC"], ["ADAMS, ANN", 1, 0, 3], ["BAKER, BOB", 2, 2, 2], ["CRUMB, CY", 1, 1, 1]]);
    const result = read(survey, withRange, courses, limits);
    assert.deepEqual([result.tables.faculty[0]["min tc"], result.tables.faculty[0]["max tc"]], ["0", "3"]);
    assert.ok(!result.recommendations.some((r) => r.includes("uGrad TC")));
});

test("the latest response is used, whatever its place in the file", () => {
    const ann = all.tables.preferences.filter((p) => p.faculty === "ADAMS, ANN");
    assert.equal(ann.find((p) => p.course === "Fall - ASEN 1000: Alpha").rank, 1);
    assert.deepEqual([all.tables.faculty[0]["max fall"], all.tables.faculty[0]["max spring"]], ["", 0]);  // away in the Spring
});

test("survey answers are matched to courses despite notes and punctuation", () => {
    const ann = Object.fromEntries(all.tables.preferences.filter((p) => p.faculty === "ADAMS, ANN").map((p) => [p.course, p.rank]));
    assert.deepEqual(ann, {
        "Fall - ASEN 1000: Alpha": 1,
        "Spring - ASEN 2000: Beta": 1,        // tied with #1; not confused with the Summer course of the same number
        "Fall - ASEN 3000 Gamma": 1,          // tied with #3, which is blank, so it takes the rank of #2
        "Fall and Spring - ASEN 4018/4028: Senior Projects (Tech Support)": 5,
    });
    assert.ok(all.warnings.some((w) => w.includes("Not Listed") && w.includes("ADAMS, ANN")));
});

test("a course listed twice keeps its better rank", () => {
    assert.deepEqual(all.tables.preferences.filter((p) => p.faculty === "BAKER, BOB"), [{ faculty: "BAKER, BOB", course: "Spring - ASEN 2000: Beta", rank: 1 }]);
});

test("people and responses that do not line up are reported", () => {
    const has = (text) => all.warnings.some((w) => w.includes(text));
    assert.ok(has('"DOE, DEE" is not in the faculty list'));
    assert.ok(has("no response from CRUMB, CY"));
    assert.deepEqual([all.tables.faculty[1]["max fall"], all.tables.faculty[1]["max spring"]], [0, 0]);
});

test("forcings are matched to the course list; a missing bannings file stays missing", () => {
    assert.deepEqual(all.tables.forced.map((f) => [f.faculty, f.course]), [["CRUMB, CY", "Fall - ASEN 3000 Gamma"]]);
    assert.equal(all.tables.banned, undefined);
    assert.equal(read(survey, faculty, courses, limits).tables.forced, undefined);
});

test("a previous result is passed through as assignments, not taken for the forcings", () => {
    const result = csv("teaching result.csv", [["Course", "Faculty", "Sections", "TC", "Rank", "Lock"], ["Fall - ASEN 1000: Alpha", "ADAMS, ANN", 1, "1.00", 1, "x"]]);
    const { tables } = read(survey, faculty, courses, forcings, limits, result);
    assert.equal(tables.forced.length, 1);
    assert.deepEqual(buildData(tables).data.locked, [{ faculty: "ADAMS, ANN", course: "Fall - ASEN 1000: Alpha", sections: 1 }]);
    assert.equal(all.tables.assignments, undefined);
});

test("a preferences file replaces the survey's rankings", () => {
    const preferences = csv("preferences.csv", [["Faculty", "Course", "Rank"], ["ADAMS, ANN", "Spring - ASEN 2000: Beta", 1], ["CRUMB, CY", "Fall - ASEN 3000: Gamma (75 cap)", 2]]);
    const expected = [{ faculty: "ADAMS, ANN", course: "Spring - ASEN 2000: Beta", rank: "1" }, { faculty: "CRUMB, CY", course: "Fall - ASEN 3000 Gamma", rank: "2" }];

    const both = read(survey, faculty, courses, limits, preferences);
    assert.deepEqual(both.tables.preferences, expected);
    assert.equal(both.tables.banned, undefined);                    // not taken for the bannings
    assert.equal(both.tables.faculty[0]["max spring"], 0);          // still read from the survey
    assert.ok(both.warnings.some((w) => w.includes("survey's rankings are ignored")));
    assert.ok(!both.warnings.some((w) => w.includes("no response from")));
    assert.ok(!both.recommendations.some((r) => r.includes('"preferences" table')));
});

test("Max Fall and Max Spring columns in the faculty file are used instead of the survey", () => {
    // In the survey Ann is away in the Spring; the faculty file says the Fall, and caps her Spring at 2.
    const withColumns = csv("faculty.csv", [["Name", "uGrad TC", "Max Fall", "Max Spring"], ["ADAMS, ANN", 1, 0, 2], ["BAKER, BOB", 2, "", ""], ["CRUMB, CY", 1, "", ""]]);
    const result = read(survey, withColumns, courses, limits);
    const none = { Fall: Infinity, Spring: Infinity };
    assert.deepEqual(buildData(result.tables).data.faculty.map((f) => f.maxSemesterTC), [{ Fall: 0, Spring: 2 }, none, none]);
    assert.ok(!result.recommendations.some((r) => r.includes('"Max Fall" and "Max Spring" columns')));
});

// DEPRECATED 2026-12-18: delete this test with the Unavailable column, after 2027-01-18.
test("the deprecated Unavailable column in the faculty file is still used instead of the survey", () => {
    const withColumn = csv("faculty.csv", [["Name", "uGrad TC", "Unavailable"], ["ADAMS, ANN", 1, "Fall"], ["BAKER, BOB", 2, ""], ["CRUMB, CY", 1, ""]]);
    const { data, warnings } = buildData(read(survey, withColumn, courses, limits).tables);
    assert.deepEqual(data.faculty[0].maxSemesterTC, { Fall: 0, Spring: Infinity });
    assert.ok(warnings.some((w) => w.includes("deprecated")));
});

test("the semester is read from the course name, unless the courses file has a Semester column", () => {
    assert.deepEqual(all.tables.courses.map((c) => c.semester), ["Fall", "Spring", "Fall", "Fall and Spring", "Fall and Spring", ""]);
    const withSemester = csv("courses.csv", [["Course", "Min TC", "Max TC", "TC Per Split", "Max TC per Faculty", "Semester"], ["Fall - ASEN 1000: Alpha", 1, 1, 1, 1, "Spring"]]);
    const result = read(survey, faculty, withSemester, limits);
    assert.deepEqual(result.tables.courses.map((c) => c.semester), ["Spring"]);
    assert.ok(!result.recommendations.some((r) => r.includes('"Semester" column')));
});

test("the limits file is passed through, and may have no rows", () => {
    assert.equal(all.tables.limits.length, 1);
    const empty = csv("limits.csv", [["Type", "Courses", "Operator", "Limit"]]);
    assert.deepEqual(read(survey, faculty, courses, empty).tables.limits, []);
});

test("recommendations point toward the standard format", () => {
    const recommended = all.recommendations;
    for (const text of ['"Min TC" and "Max TC"', '"Max Fall" and "Max Spring" columns', '"Semester" column', '"preferences" table', 'rename "forcings.csv" to "forced"']) {
        assert.ok(recommended.some((w) => w.includes(text)), text);
    }
});

test("a missing file is an error", () => {
    assert.throws(() => read(survey, faculty, limits), /could not find the courses file/);
    assert.throws(() => read(faculty, courses, limits), /could not find the survey file/);
    const preferences = csv("preferences.csv", [["Faculty", "Course", "Rank"], ["ADAMS, ANN", "Spring - ASEN 2000: Beta", 1]]);
    assert.throws(() => read(faculty, courses, limits, preferences), /could not find the survey file/);  // even with preferences
    assert.throws(() => read(survey, faculty, courses, forcings), /no limits file among the files chosen/);
});

test("the staff tables may be tabs in one workbook", () => {
    const workbook = XLSX.utils.book_new();
    const tab = (name, rows) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
    tab("faculty", [["Name", "uGrad TC", "Max Fall", "Max Spring"], ["ADAMS, ANN", 1, 0, ""], ["BAKER, BOB", 1, "", ""]]);
    tab("courses", [["Course", "Min TC", "Max TC", "TC Per Split", "Max TC per Faculty"], ["Fall - ASEN 1000: Alpha", 1, 1, 1, 1], ["Spring - ASEN 2000: Beta", 1, 1, 1, 1]]);
    tab("survey", [SURVEY_COLUMNS, SURVEY_COLUMNS, SURVEY_COLUMNS, response({ "Q Name": "BAKER, BOB", "Q1 _1": "Fall - ASEN 1000: Alpha (180 cap)" })]);
    tab("forced", [["Faculty", "Course", "Sections"], ["ADAMS, ANN", "Spring - ASEN 2000: Beta (30 cap)", 1]]);
    tab("limits", [["Type", "Courses", "Operator", "Limit"]]);
    const result = read({ name: "Full Files.xlsx", bytes: XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) });

    assert.equal(result.tables.courses.length, 2);
    assert.deepEqual(result.tables.preferences, [{ faculty: "BAKER, BOB", course: "Fall - ASEN 1000: Alpha", rank: 1 }]);
    assert.equal(result.tables.forced[0].course, "Spring - ASEN 2000: Beta");
    assert.deepEqual(result.tables.limits, []);
    // Tabs already have the standard names and are already in one workbook: nothing to recommend about either.
    assert.ok(!result.recommendations.some((r) => /name the faculty|rename|one workbook/.test(r)), result.recommendations.join("\n"));
});

test("the converted tables solve", async () => {
    const { data, warnings } = buildData(all.tables);
    assert.deepEqual(warnings, ["BAKER, BOB has a Min TC of 2, but their Max Fall and Max Spring allow only 0"]);
    const { rows } = solveAssignment(await loadHighs(), data, constraints, objectives(data));
    const teaches = (name) => rows.filter((r) => r.faculty === name).map((r) => r.course);
    assert.deepEqual(teaches("ADAMS, ANN"), ["Fall - ASEN 1000: Alpha"]);   // Ann is away in the Spring
    // Cy is forced into Gamma and is also the only one free to take Beta in the Spring.
    assert.deepEqual(teaches("CRUMB, CY").sort(), ["Fall - ASEN 3000 Gamma", "Spring - ASEN 2000: Beta"]);
});
