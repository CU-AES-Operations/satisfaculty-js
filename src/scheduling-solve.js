// Build the scheduling model, solve it, and turn the solution into a table.
// Used by both the Node run script and the web page.
import { lexicographicOptimize } from "./lexmip.js";
import { ScheduleModel, sum, times } from "./scheduling.js";
import { clock } from "./scheduling-inputs.js";

// The columns of the result: the schedule tab of the workbook, and the csv file.
export const COLUMNS = ["Course", "Original Course", "Room", "Slot", "Days", "Start", "End", "Instructors", "Enrollment", "Final", "Lock", "Note"];

// One row per course, in the order of the courses table: where and when it meets.
function rowsOf(model, x) {
    const { courses, rooms, slots, instructors, previous } = model.data;
    const locked = new Set(previous.filter((was) => was.lock).map((was) => was.c));
    return model.schedule(x).map((key, c) => {
        const course = courses[c], slot = slots[key.t];
        return {
            "Course": course.name,
            "Original Course": course.name,
            "Room": rooms[key.r].name,
            "Slot": slot.name,
            "Days": slot.daysText,
            "Start": clock(slot.start),
            "End": clock(slot.end),
            "Instructors": course.instructors.map((i) => instructors[i].name).join("; "),
            "Enrollment": course.enrollment,
            "Final": model.examPeriod(key)?.text ?? "",
            "Lock": locked.has(c) ? "x" : "",
            "Note": course.note,
        };
    });
}

// constraints, objectives: as listed in rules/scheduling.js. options: { timeLimit, onStage } (see lexmip.js);
// onStage(stage, rows) gets the schedule as it stands after each stage.
// Returns { rows,                                            the schedule (see COLUMNS)
//           stages: [{ name, value, seconds, optimal }],     one per solve
//           goals: [{ name, row, priority, sense, value, optimal }] }   one per goal: its value in the schedule
export function solveSchedule(highs, data, constraints, objectives, log = () => {}, options = {}) {
    const model = new ScheduleModel(data);
    for (const constraint of constraints) constraint.apply(model);
    const goals = objectives.map((goal) => ({ ...goal, terms: goal.terms(model) }));

    // Goals with the same priority make one stage: the sum of those to minimize, minus those to maximize.
    // A goal that no class can count toward is left out: there is nothing to solve.
    const stages = [];
    for (const priority of new Set(goals.map((goal) => goal.priority))) {
        const together = goals.filter((goal) => goal.priority === priority && goal.terms.length > 0);
        if (together.length === 1) stages.push(together[0]);
        if (together.length > 1) {
            stages.push({
                name: together.map((goal) => goal.name).join("  +  "),
                sense: "minimize",
                terms: sum(...together.map((goal) => times(goal.sense === "maximize" ? -1 : 1, goal.terms))),
                tolerance: Math.max(...together.map((goal) => goal.tolerance)),
                priority,
            });
        }
    }
    if (stages.length === 0) stages.push({ name: "Any schedule that keeps the rules", sense: "minimize", terms: [] });

    const { x, stages: solved } = lexicographicOptimize(highs, model.problem, stages, log,
        { timeLimit: options.timeLimit, onStage: (stage, solution) => options.onStage?.(stage, rowsOf(model, solution)) });

    const optimal = new Map(stages.map((stage, s) => [stage.priority, solved[s].optimal]));
    return {
        rows: rowsOf(model, x),
        stages: solved,
        goals: goals.map((goal) => ({
            name: goal.name, row: goal.row, priority: goal.priority, sense: goal.sense,
            value: goal.terms.reduce((total, [variable, coefficient]) => total + coefficient * x[variable], 0),
            optimal: optimal.get(goal.priority) ?? true,
        })),
    };
}

export function toCSV(rows) {
    const cell = (value) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));
    return [COLUMNS, ...rows.map((row) => COLUMNS.map((column) => row[column]))].map((line) => line.map(cell).join(",")).join("\n") + "\n";
}
