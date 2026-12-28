// Build the scheduling model, solve it, and turn the solution into a table.
// Used by both the Node run script and the web page.
import { lexicographicOptimize } from "./lexmip.js";
import { ScheduleModel, sum, times } from "./scheduling.js";
import { clock } from "./scheduling-inputs.js";

// The columns of the result: the schedule tab of the workbook, and the csv file.
//   Course           the name to publish: the course's name, unless a "Renumber sections" rule swapped it
//   Original Course  the course's name in the courses table
//   Changed          what this result changed, compared with the schedule tab as it was:
//                    blank, "new", or "was <room>, <slot>"
export const COLUMNS = ["Course", "Original Course", "Room", "Slot", "Days", "Start", "End", "Instructors", "Enrollment", "Final", "Lock", "Changed", "Note"];

// The name each course is published under. groups: lists of courses, one for each "Renumber sections" rule.
// Within a group, the sections of one course (names that differ only after the last "-") swap names so that
// the lowest section number goes to the class that starts earliest in the day, and so on.
function publishedNames(data, schedule, groups) {
    const names = data.courses.map((course) => course.name);
    const inOrder = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    for (const group of groups) {
        for (const sections of Map.groupBy(group, (c) => names[c].replace(/-[^-]*$/, "")).values()) {
            const free = sections.map((c) => data.courses[c].name).sort(inOrder);
            const start = (c) => data.slots[schedule[c].t].start;
            const earliestFirst = [...sections].sort((a, b) => start(a) - start(b) || inOrder(data.courses[a].name, data.courses[b].name));
            earliestFirst.forEach((c, k) => { names[c] = free[k]; });
        }
    }
    return names;
}

// One row per course, in the order of the courses table: where and when it meets.
function rowsOf(model, x, renumber = []) {
    const { courses, rooms, slots, instructors, previous } = model.data;
    const before = new Map(previous.map((was) => [was.c, was]));
    const schedule = model.schedule(x);
    const names = publishedNames(model.data, schedule, renumber);
    return schedule.map((key, c) => {
        const course = courses[c], slot = slots[key.t], was = before.get(c);
        let changed = "";
        if (previous.length > 0 && !was) changed = "new";
        if (was && (was.r !== key.r || was.t !== key.t)) changed = `was ${was.where}`;
        return {
            "Course": names[c],
            "Original Course": course.name,
            "Room": rooms[key.r].name,
            "Slot": slot.name,
            "Days": slot.daysText,
            "Start": clock(slot.start),
            "End": clock(slot.end),
            "Instructors": course.instructors.map((i) => instructors[i].name).join("; "),
            "Enrollment": course.enrollment,
            "Final": model.examPeriod(key)?.text ?? "",
            "Lock": was?.lock ? "x" : "",
            "Changed": changed,
            "Note": course.note,
        };
    });
}

// constraints, objectives: as listed in rules/scheduling.js.
// options: { timeLimit, onStage, renumber }. timeLimit: see lexmip.js. onStage(stage, rows, goals) gets the
// schedule as it stands after each stage, with every goal's value in it; stage.priority says which goals that
// stage solved. renumber: the groups of sections to rename in the result (see publishedNames).
// Returns { rows,                                            the schedule (see COLUMNS)
//           stages: [{ name, value, seconds, optimal, priority }],   one per solve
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

    // Each goal's value in a solution.
    const valued = (x) => goals.map((goal) => ({
        name: goal.name, row: goal.row, priority: goal.priority, sense: goal.sense,
        value: goal.terms.reduce((total, [variable, coefficient]) => total + coefficient * x[variable], 0),
    }));
    let s = 0;
    const { x, stages: solved } = lexicographicOptimize(highs, model.problem, stages, log, {
        timeLimit: options.timeLimit,
        onStage: (stage, solution) => options.onStage?.({ ...stage, priority: stages[s++].priority }, rowsOf(model, solution, options.renumber), valued(solution)),
    });

    const optimal = new Map(stages.map((stage, k) => [stage.priority, solved[k].optimal]));
    return {
        rows: rowsOf(model, x, options.renumber),
        stages: solved.map((stage, k) => ({ ...stage, priority: stages[k].priority })),
        goals: valued(x).map((goal) => ({ ...goal, optimal: optimal.get(goal.priority) ?? true })),
    };
}

export function toCSV(rows) {
    const cell = (value) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));
    return [COLUMNS, ...rows.map((row) => COLUMNS.map((column) => row[column]))].map((line) => line.map(cell).join(",")).join("\n") + "\n";
}
