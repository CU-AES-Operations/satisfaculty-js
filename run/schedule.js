// Course scheduling from the command line.
// Usage: node run/schedule.js examples/scheduling-example/scheduling-example.xlsx     (one workbook with a tab per table)
//    or: node run/schedule.js examples/scheduling-example/*.csv                       (one file per table)
// Add --time-limit=30 to give each goal at most that many seconds.
// Writes schedule.csv. A workbook is updated in place: the result goes into its schedule tab.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import loadHighs from "highs";
import { readTables } from "../src/inputs.js";
import { tableNamed, buildData } from "../src/scheduling-inputs.js";
import { solveSchedule, toCSV } from "../src/scheduling-solve.js";
import { writeSchedule } from "../src/workbook.js";
import { RULES, constraints, objectives, renumbering } from "../rules/scheduling.js";

const XLSX = createRequire(import.meta.url)("xlsx");
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--")).map((name) => ({ name, bytes: readFileSync(name) }));
const { data, warnings } = buildData(readTables(XLSX, files, tableNamed), RULES);
for (const warning of warnings) console.log("Warning: " + warning);

const highs = await loadHighs();
const timeLimit = option("time-limit") ? Number(option("time-limit")) : Infinity;
const { rows, goals } = solveSchedule(highs, data, constraints(data), objectives(data), console.log, { timeLimit, renumber: renumbering(data) });

console.log("\nGoals, in priority order:");
for (const goal of goals) console.log(`${String(goal.priority).padStart(4)}  ${goal.value.toFixed(2).padStart(9)}  ${goal.optimal ? " " : "*"} ${goal.name}`);
if (goals.some((goal) => !goal.optimal)) console.log("* ran out of time: the best schedule found by then was kept");
writeFileSync("schedule.csv", toCSV(rows));
console.log(`Wrote schedule.csv (${rows.length} courses)`);

// The workbook that was given, with the result put into its schedule tab (see src/workbook.js).
const workbooks = files.filter((file) => file.name.toLowerCase().endsWith(".xlsx"));
if (workbooks.length === 1) {
    try {
        const { bytes, warnings: notes } = writeSchedule(XLSX, workbooks[0].bytes, rows);
        writeFileSync(workbooks[0].name, bytes);
        console.log(`Updated the schedule tab of ${workbooks[0].name}`);
        for (const note of notes) console.log("Warning: " + note);
    } catch (error) {
        console.log("The workbook was not updated: " + error.message);
    }
}
