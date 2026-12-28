// Solve the made-up scheduling example and check the result.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import loadHighs from "highs";
import { readTables } from "../src/inputs.js";
import { tableNamed, buildData } from "../src/scheduling-inputs.js";
import { solveSchedule, toCSV, COLUMNS } from "../src/scheduling-solve.js";
import { RULES, constraints, objectives } from "../rules/scheduling.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const DIR = "examples/scheduling-example/";
const read = (names) => buildData(readTables(XLSX, names.map((name) => ({ name, bytes: readFileSync(DIR + name) })), tableNamed), RULES);

test("the example workbook and its csv files hold the same tables", () => {
    const workbook = read(["scheduling-example.xlsx"]);
    const csv = read(readdirSync(DIR).filter((name) => name.endsWith(".csv")));
    assert.deepEqual(csv, workbook);
    assert.deepEqual(workbook.warnings, []);
    assert.equal(workbook.data.courses.length, 85);
    assert.equal(workbook.data.rules.length, 13);
});

test("solving the example", async () => {
    const { data } = read(["scheduling-example.xlsx"]);
    data.rules.find((rule) => rule.type === "room fill").off = true;  // the slowest goal: left out to keep the tests quick
    const { rows, goals, stages } = solveSchedule(await loadHighs(), data, constraints(data), objectives(data));
    // Minutes after 17:00; labs back to back; mornings of those who asked; teaching days over 3;
    // then two goals of one priority, solved as their sum: classes before 9:00, and on Friday afternoon.
    assert.deepEqual(goals.slice(0, 4).map((goal) => goal.value), [30, 2, 0, 0]);
    assert.equal(goals[4].value + goals[5].value, 19);
    assert.equal(stages.length, 5);
    assert.ok(stages.every((stage) => stage.optimal));

    // The schedule keeps the rules of the example.
    const row = Object.fromEntries(rows.map((r) => [r.Course, r]));
    assert.equal(rows.length, 85);
    assert.equal(new Set(rows.map((r) => `${r.Room} ${r.Slot}`)).size, 85);  // nothing shares a room and slot
    assert.equal(new Set(["DEPT-4028-011", "DEPT-4028-012", "DEPT-4028-013"].map((name) => row[name].Slot)).size, 1);
    assert.equal(new Set(["DEPT-2401-001", "DEPT-2403-001", "DEPT-2501-010"].map((name) => row[name].Slot)).size, 3);
    for (const name of ["DEPT-2501-011", "DEPT-2501-012", "DEPT-2501-013"]) assert.match(row[name].Days, /^TH?$/);
    for (const r of rows.filter((r) => r.Instructors === "Mason")) assert.ok(Number(r.End.split(":")[0]) < 15 || r.End === "15:00");
    assert.equal(new Set(rows.filter((r) => r.Course.startsWith("DEPT-2502-02")).map((r) => r.Room)).size, 1);

    const csv = toCSV(rows).split("\n");
    assert.equal(csv[0], COLUMNS.join(","));
    assert.equal(csv.length, 87);
});
