// The staff docs must describe the tables as they are.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COLUMNS } from "../src/inputs.js";
import { COLUMNS as ASSIGNMENT_COLUMNS } from "../src/workbook.js";
import { COLUMNS as SCHEDULING_COLUMNS } from "../src/scheduling-inputs.js";
import { COLUMNS as SCHEDULE_COLUMNS } from "../src/scheduling-solve.js";
import { RULES } from "../rules/scheduling.js";

const docs = readFileSync("teaching-assignments/docs.html", "utf8");
const schedulingDocs = readFileSync("course-scheduling/docs.html", "utf8");

// The part of a docs page about one table: the section whose id is the table's name (with - for a space).
function sectionOf(page, table) {
    const start = page.indexOf(`<section class="panel" id="${table.replace(" ", "-")}">`);
    assert.ok(start >= 0, `docs.html needs a section with id="${table.replace(" ", "-")}"`);
    return page.slice(start, page.indexOf("</section>", start));
}

test("the docs have a section for every table, listing each of its columns", () => {
    for (const [page, tables] of [[docs, { ...COLUMNS, assignments: ASSIGNMENT_COLUMNS }], [schedulingDocs, { ...SCHEDULING_COLUMNS, schedule: SCHEDULE_COLUMNS }]]) {
        for (const [table, columns] of Object.entries(tables)) {
            for (const column of columns) assert.ok(sectionOf(page, table).includes(`<tr><td>${column}</td>`), `the ${table} section must list "${column}"`);
        }
    }
});

test("the scheduling docs list every rule that the rules tab can use", () => {
    const section = sectionOf(schedulingDocs, "rules").toLowerCase();
    for (const rule of Object.keys(RULES)) assert.ok(section.includes(`<tr><td>${rule}</td>`), `the rules section must list "${rule}"`);
});

test("the page links each table's card to its section of the docs", () => {
    assert.ok(readFileSync("teaching-assignments/index.html", "utf8").includes("docs.html#${name}"));
    assert.ok(readFileSync("course-scheduling/index.html", "utf8").includes('docs.html#${name.replace(" ", "-")}'));
});
