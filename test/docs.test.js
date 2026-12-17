// The staff docs must describe the tables as they are.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COLUMNS } from "../src/inputs.js";
import { COLUMNS as ASSIGNMENT_COLUMNS } from "../src/workbook.js";

const docs = readFileSync("teaching-assignments/docs.html", "utf8");

test("the docs have a section for every table, listing each of its columns", () => {
    for (const [table, columns] of Object.entries({ ...COLUMNS, assignments: ASSIGNMENT_COLUMNS })) {
        const start = docs.indexOf(`<section class="panel" id="${table}">`);
        assert.ok(start >= 0, `docs.html needs a section with id="${table}"`);
        const section = docs.slice(start, docs.indexOf("</section>", start));
        for (const column of columns) assert.ok(section.includes(`<tr><td>${column}</td>`), `the ${table} section must list "${column}"`);
    }
});

test("the page links each table's card to its section of the docs", () => {
    assert.ok(readFileSync("teaching-assignments/index.html", "utf8").includes("docs.html#${name}"));
});
