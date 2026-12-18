// Putting a result back into the workbook it came from.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readTables, buildData } from "../src/inputs.js";
import { planRows, writeAssignments, blankWorkbook } from "../src/workbook.js";

const XLSX = createRequire(import.meta.url)("xlsx");

// A row of a result. A course nobody teaches has no faculty and no sections.
const solved = (course, faculty, sections = faculty ? 1 : 0, lock = "") => ({ course, faculty, sections, tc: sections, rank: faculty ? 1 : "", lock });
const FACULTY = ["Ann", "Bob", "Cat", "Dan"];

// A workbook with a faculty tab and, if rows are given, an assignments tab holding them (first row = column names).
function workbook(assignmentRows) {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Name", "Min TC", "Max TC"], ["Ann", 1, 1]]), "faculty");
    if (assignmentRows) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(assignmentRows), "assignments");
    return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
}

// The parts of an xlsx file as { path: text }.
function parts(bytes) {
    const zip = XLSX.CFB.read(bytes, { type: "array" });
    return Object.fromEntries(zip.FullPaths.map((path, i) => [path.replace(/^Root Entry\//, ""), Buffer.from(zip.FileIndex[i].content ?? []).toString()]));
}

// Replace text in one part of an xlsx file: used to give cells formatting, which SheetJS cannot write.
function patch(bytes, path, from, to) {
    const zip = XLSX.CFB.read(bytes, { type: "array" });
    const entry = zip.FileIndex[zip.FullPaths.findIndex((p) => p.endsWith(path))];
    const text = Buffer.from(entry.content).toString();
    assert.ok(text.includes(from), `${path} should contain ${from}`);
    entry.content = Buffer.from(text.replace(from, to));
    entry.size = entry.content.length;
    return new Uint8Array(XLSX.CFB.write(zip, { fileType: "zip", type: "array" }));
}

const rowsOf = (bytes, tab = "assignments") => XLSX.utils.sheet_to_json(XLSX.read(bytes, { type: "array" }).Sheets[tab], { header: 1, defval: "" });

test("rows are matched course by course: same person, then takeover, then insert or delete", () => {
    const existing = [
        { row: 2, course: "A", faculty: "Ann", sections: 1 },
        { row: 3, course: "A", faculty: "Bob", sections: 1 },
        { row: 4, course: "B", faculty: "Cat", sections: 2 },
        { row: 5, course: "C", faculty: "Dan", sections: 1 },
        { row: 6, course: "C", faculty: "Ann", sections: 1 },
    ];
    const result = [
        solved("A", "Cat"), solved("A", "Bob", 2), solved("A", "Dan"),  // Bob stays, Cat takes Ann's row, Dan is new
        solved("B", "Cat", 2),                                           // unchanged
        solved("C", "Ann"),                                              // Dan's row goes
        solved("D", ""),                                                 // a course the tab does not have yet
    ];
    const plan = planRows(existing, result, FACULTY);
    assert.deepEqual(plan.updates.map((u) => [u.row, u.to.faculty, u.changed]), [
        [3, "Bob", "was 1 section"], [2, "Cat", "was Ann"], [4, "Cat", ""], [6, "Ann", ""],
    ]);
    assert.deepEqual(plan.inserts.map((i) => [i.after, i.to.course, i.to.faculty, i.changed]), [[3, "A", "Dan", "new"], [null, "D", "", "new"]]);
    assert.deepEqual(plan.deletes.map((d) => d.row), [5]);
});

test("rows with an unknown course or person are left alone, and a first fill marks nothing as changed", () => {
    const existing = [{ row: 2, course: "Old course", faculty: "Ann", sections: 1 }, { row: 3, course: "A", faculty: "Nobody we know", sections: 1 }];
    const plan = planRows(existing, [solved("A", "Ann")], FACULTY);
    assert.deepEqual([plan.updates, plan.deletes], [[], []]);
    assert.deepEqual(plan.inserts.map((i) => [i.after, i.changed]), [[3, ""]]);
});

test("a workbook without an assignments tab gets one with a highlight rule, and the other tabs do not change", () => {
    const before = workbook();
    const { bytes, removed } = writeAssignments(XLSX, before, [solved("A", "Ann", 1, "x"), solved("B", "")], FACULTY);
    assert.deepEqual(removed, []);
    assert.deepEqual(rowsOf(bytes), [
        ["Course", "Faculty", "Sections", "TC", "Rank", "Lock", "Changed"],
        ["A", "Ann", 1, 1, 1, "x", ""],
        ["B", "", 0, 0, "", "", ""],
    ]);
    const was = parts(before), now = parts(bytes);
    for (const path of Object.keys(was)) {
        if (!["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "[Content_Types].xml", "xl/styles.xml"].includes(path)) assert.equal(now[path], was[path], path);
    }
    // The rule highlighting changed rows points at a fill that was added to the workbook's styles.
    const rule = /<cfRule type="expression" dxfId="(\d+)"/.exec(now["xl/worksheets/satisfaculty-assignments.xml"]);
    assert.equal(Number(/<dxfs count="(\d+)"/.exec(now["xl/styles.xml"])[1]), Number(rule[1]) + 1);
    assert.equal(now["xl/styles.xml"].replace(/<dxfs.*<\/dxfs>/s, ""), was["xl/styles.xml"].replace(/<dxfs[^>]*\/>|<dxfs.*<\/dxfs>/s, ""));
    // The file reads back as inputs, with the locked row.
    const tables = readTables(XLSX, [{ name: "book.xlsx", bytes }]);
    assert.deepEqual(tables.assignments.map((row) => [row.course, row.faculty, row.lock]), [["A", "Ann", "x"], ["B", "", ""]]);
});

test("only the values that differ are edited: order, formatting and other columns stay", () => {
    // The staff's own layout: columns in another order, a Notes column, and a highlighted cell (style 1) on Bob.
    let before = workbook([
        ["Faculty", "Course", "Notes", "Sections", "Lock"],
        ["Ann", "A", "note on row 2", 1, ""],
        ["Bob", "A", "note on row 3", 1, ""],
        ["Cat", "B", "note on row 4", 1, "x"],
        ["Dan", "C", "note on row 5", 1, ""],
    ]);
    before = patch(before, "sheet2.xml", '<c r="A3"', '<c r="A3" s="1"');
    const result = [solved("A", "Ann"), solved("A", "Dan"), solved("A", "Bob"), solved("B", "Cat", 1, "x"), solved("C", "")];
    // Ann and Cat are unchanged; Dan is new on A (inserted under Bob); C's row loses Dan and becomes untaught.
    const { bytes, removed } = writeAssignments(XLSX, before, result, FACULTY);
    assert.deepEqual(removed, []);
    assert.deepEqual(rowsOf(bytes), [
        ["Faculty", "Course", "Notes", "Sections", "Lock", "TC", "Rank", "Changed"],
        ["Ann", "A", "note on row 2", 1, "", 1, 1, ""],
        ["Bob", "A", "note on row 3", 1, "", 1, 1, ""],
        ["Dan", "A", "", 1, "", 1, 1, "new"],
        ["Cat", "B", "note on row 4", 1, "x", 1, 1, ""],
        ["", "C", "note on row 5", 0, "", 0, "", "was Dan"],
    ]);
    const xml = parts(bytes)["xl/worksheets/sheet2.xml"];
    assert.match(xml, /<c r="A3" s="1"/);     // Bob's highlight is still there
    assert.match(xml, /<dimension ref="A1:H6"\/>/);
    // Solving again from this file with the same result changes nothing but the Changed notes.
    const again = writeAssignments(XLSX, bytes, result, FACULTY);
    assert.deepEqual(rowsOf(again.bytes).map((row) => row.slice(0, 7)), rowsOf(bytes).map((row) => row.slice(0, 7)));
    assert.deepEqual(rowsOf(again.bytes).map((row) => row[7]), ["Changed", "", "", "", "", ""]);
});

test("a deleted row is reported, and a highlight moves up with its row", () => {
    let before = workbook([
        ["Course", "Faculty", "Sections"],
        ["A", "Ann", 1],
        ["A", "Bob", 1],
        ["B", "Cat", 1],
    ]);
    before = patch(before, "sheet2.xml", '<c r="B4"', '<c r="B4" s="1"');
    const { bytes, removed } = writeAssignments(XLSX, before, [solved("A", "Ann", 2), solved("B", "Dan")], FACULTY);
    assert.deepEqual(removed, [{ course: "A", faculty: "Bob" }]);
    assert.deepEqual(rowsOf(bytes).map((row) => [row[0], row[1], row[2], row[6]]), [
        ["Course", "Faculty", "Sections", "Changed"],
        ["A", "Ann", 2, "was 1 section"],
        ["B", "Dan", 1, "was Cat"],
    ]);
    assert.match(parts(bytes)["xl/worksheets/sheet2.xml"], /<c r="B3" s="1" t="inlineStr"><is><t xml:space="preserve">Dan</);
});

test("a tab with merged cells is refused rather than damaged", () => {
    const before = patch(workbook([["Course", "Faculty"], ["A", "Ann"]]), "sheet2.xml", "</sheetData>", '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>');
    assert.throws(() => writeAssignments(XLSX, before, [solved("A", "Ann")], FACULTY), /merged cells/);
});

test("formulas are refused in the assignments tab, and warned about in the other tabs", () => {
    const formula = { t: "n", v: 2, f: "C2*2" };
    const inTab = workbook([["Course", "Faculty", "Sections", "Double"], ["A", "Ann", 1, formula]]);
    assert.throws(() => writeAssignments(XLSX, inTab, [solved("A", "Ann")], FACULTY), /formulas/);

    const book = XLSX.read(workbook([["Course", "Faculty"], ["A", "Ann"]]), { type: "array" });
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Total", { t: "n", v: 1, f: "SUM(assignments!C:C)" }]]), "summary");
    const elsewhere = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
    const { bytes, warnings } = writeAssignments(XLSX, elsewhere, [solved("A", "Ann", 2)], FACULTY);
    assert.match(warnings[0], /^Formulas in other tabs \(summary\) may show old results/);
    assert.equal(XLSX.read(bytes, { type: "array" }).Sheets.summary.B1.f, "SUM(assignments!C:C)");

    assert.deepEqual(writeAssignments(XLSX, workbook([["Course", "Faculty"], ["A", "Ann"]]), [solved("A", "Ann")], FACULTY).warnings, []);
});

test("the written workbook reads back as locked assignments", () => {
    const { bytes } = writeAssignments(XLSX, workbook(), [solved("Fall A", "Ann", 1, "x"), solved("Spring B", "")], ["Ann", "Bob"]);
    const tables = readTables(XLSX, [{ name: "book.xlsx", bytes }]);
    Object.assign(tables, {
        faculty: [{ name: "Ann", "min tc": 0, "max tc": 2, unavailable: "" }, { name: "Bob", "min tc": 0, "max tc": 0, unavailable: "" }],
        courses: [
            { course: "Fall A", "min tc": 1, "max tc": 1, "tc per split": 1, "max tc per faculty": 1, semester: "Fall" },
            { course: "Spring B", "min tc": 0, "max tc": 1, "tc per split": 1, "max tc per faculty": 1, semester: "Spring" },
        ],
        preferences: [{ faculty: "Ann", course: "Fall A", rank: 1 }],
    });
    assert.deepEqual(buildData(tables).data.locked, [{ faculty: "Ann", course: "Fall A", sections: 1 }]);
});

test("the blank template, once filled in, is read as the input tables and takes a result", () => {
    // Fill in one row per tab, under the column names the template came with.
    const book = XLSX.read(blankWorkbook(XLSX), { type: "array" });
    assert.deepEqual(book.SheetNames, ["faculty", "courses", "preferences", "forced", "banned", "limits"]);
    const fill = (tab, row) => XLSX.utils.sheet_add_aoa(book.Sheets[tab], [row], { origin: -1 });
    fill("faculty", ["Ann", 1, 1, ""]);
    fill("faculty", ["Bob", 0, 1, "Fall"]);
    fill("courses", ["Fall A", 1, 1, 1, 1, "Fall"]);
    fill("preferences", ["Ann", "Fall A", 1]);
    fill("forced", ["Ann", "Fall A", 1]);
    fill("banned", ["Bob", "Fall A"]);
    fill("limits", ["Teaching", "Fall A", "at most", 1]);
    const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));

    const { data, warnings } = buildData(readTables(XLSX, [{ name: "template.xlsx", bytes }]));
    assert.deepEqual(warnings, []);
    assert.deepEqual(data.courses, [{ name: "Fall A", minTC: 1, maxTC: 1, tcPerSection: 1, maxTCPerFaculty: 1, semesters: ["Fall"] }]);
    assert.deepEqual(data.faculty[1], { name: "Bob", minTC: 0, maxTC: 1, unavailable: ["Fall"], maxSemesterTC: { Fall: Infinity, Spring: Infinity }, preferences: {} });
    assert.deepEqual([data.forced.length, data.banned.length, data.limits.length], [1, 1, 1]);

    const written = writeAssignments(XLSX, bytes, [solved("Fall A", "Ann")], ["Ann", "Bob"]);
    assert.deepEqual(rowsOf(written.bytes), [["Course", "Faculty", "Sections", "TC", "Rank", "Lock", "Changed"], ["Fall A", "Ann", 1, 1, 1, "", ""]]);
});
