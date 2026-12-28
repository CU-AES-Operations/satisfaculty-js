// Read the course-scheduling tables and turn them into the data the model uses.
//
// Six tables, each a tab in a workbook or a file of its own (.xlsx or .csv), read by readTables in inputs.js:
//
//   courses      Course, Instructors, Enrollment, Labels, Rooms, Time Slots, Final, Ignore, Note
//                                              Instructors: names separated by ";"
//                                              Rooms, Time Slots: where and when the course may meet (expressions)
//                                              Final: blank (no final exam), "x" (the exam period of the time slot
//                                              it gets), or an exam period of its own, e.g. "Mon 19:30-22:00"
//                                              Ignore: anything here leaves the course out
//   rooms        Room, Capacity, Labels, Time Slots
//                                              Time Slots: when the room may be used (blank: any time)
//   time slots   Slot, Days, Start, End, Labels, Rooms, Final
//                                              Days: M, T, W, TH, F run together, e.g. MWF or TTH
//                                              Start, End: 24-hour times, e.g. 8:30 and 14:05
//                                              Rooms: which rooms have this slot (blank: all)
//                                              Final: the exam period of classes that meet in this slot
//   instructors  Instructor, Labels            (optional table: only to give instructors labels)
//   rules        Rule, Courses, Instructors, Rooms, Time Slots, With, Value, Limit, Priority, Tolerance, Off, Note
//                                              Rule: one of the names in rules/scheduling.js
//                                              Courses, Instructors, Rooms, Time Slots, With: what the rule is
//                                              about (expressions; blank: all)
//                                              Priority: blank for a rule that must hold; a number for a goal
//                                              (1 is solved first; goals with the same number are added together)
//                                              Tolerance: how far later goals may push this one back, e.g. 0.05
//                                              Off: anything here leaves the rule out
//   schedule     Course, Original Course, Room, Slot, ..., Lock, Change Weight
//                                              (optional table: a previous result, as downloaded. A row with
//                                              anything in its Lock column keeps its room and time slot.
//                                              Change Weight: how much moving the class counts in the
//                                              "Minimize changes" rules; blank is 1.)
//
// Labels are separated by ";". An expression picks things by name or label: see labels.js. In an expression
// about time slots, a word can also be a day the slot meets (M, T, W, TH, F), "before 9:00" (the class starts
// before then) or "after 17:00" (it ends after then).
//
// Column names ignore capitalization and surrounding spaces. Extra columns are ignored.
//
// Staff read about these tables in course-scheduling/docs.html: keep that page in step with this file.

import { text, number } from "./inputs.js";
import { labelList, parseExpression, picks, wordsOf, called } from "./labels.js";

// The column names of the tables that staff fill in: what the blank template holds (see workbook.js).
export const COLUMNS = {
    courses: ["Course", "Instructors", "Enrollment", "Labels", "Rooms", "Time Slots", "Final", "Ignore", "Note"],
    rooms: ["Room", "Capacity", "Labels", "Time Slots"],
    "time slots": ["Slot", "Days", "Start", "End", "Labels", "Rooms", "Final"],
    instructors: ["Instructor", "Labels"],
    rules: ["Rule", "Courses", "Instructors", "Rooms", "Time Slots", "With", "Value", "Limit", "Priority", "Tolerance", "Off", "Note"],
};

// Which table a tab or file name stands for: "Time Slots", "time_slots.csv" and "timeslots" are all "time slots".
const TABLES = ["time slots", "instructors", "courses", "rooms", "rules", "schedule"];
export const tableNamed = (name) => TABLES.find((table) => name.toLowerCase().replace(/[^a-z]/g, "").includes(table.replace(" ", "")));

// A time of day in minutes after midnight, from "8:30" or from the fraction of a day that a spreadsheet
// stores for a cell it shows as a time.
export function minutes(value) {
    if (typeof value === "number" && value >= 0 && value < 1) return Math.round(value * 24 * 60);
    const parts = /^(\d{1,2}):(\d{2})(:\d{2})?$/.exec(String(value).trim());
    if (!parts) throw new Error(`"${value}" is not a time: use 24-hour times such as 8:30 or 14:05`);
    return Number(parts[1]) * 60 + Number(parts[2]);
}
export const clock = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

// "TTH" -> ["T", "TH"]
function daysOf(cell, where) {
    const days = cell.toUpperCase().replace(/\s/g, "");
    const list = days.match(/TH|[MTWF]/g) ?? [];
    if (list.length === 0 || list.join("") !== days) throw new Error(`${where}: Days must be made of M, T, W, TH and F, not "${cell}"`);
    return list;
}

// An exam period: "Mon 19:30-22:00" -> { day: "Mon", start, end, text }. Returns null if the cell is not one.
function period(cell) {
    const parts = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2}:\d{2})\s*(?:-|–|to)\s*(\d{1,2}:\d{2})$/i.exec(cell);
    if (!parts) return null;
    const day = parts[1][0].toUpperCase() + parts[1].slice(1).toLowerCase();
    return { day, start: minutes(parts[2]), end: minutes(parts[3]), text: `${day} ${parts[2]}-${parts[3]}` };
}

// A cell that is there to be marked: blank, 0, "no" and "false" are not marks; anything else is.
const marked = (row, column) => !["", "0", "no", "false"].includes(text(row, column).toLowerCase());

function unique(names, what) {
    const seen = new Set();
    for (const name of names) {
        if (seen.has(name.toLowerCase())) throw new Error(`${what} "${name}" is listed twice`);
        seen.add(name.toLowerCase());
    }
}

// A word about a time slot: its name, one of its labels, a day it meets, or "before 9:00" / "after 17:00".
const TIME_WORD = /^(before|after)\s+(\d{1,2}:\d{2})$/i;
const slotHas = (slot) => (word) => {
    const time = TIME_WORD.exec(word.text);
    if (time) return time[1].toLowerCase() === "before" ? slot.start < minutes(time[2]) : slot.end > minutes(time[2]);
    return called(slot)(word) || slot.days.some(word.fits);
};
const isDayOrTime = (word) => TIME_WORD.test(word.text) || ["M", "T", "W", "TH", "F"].some(word.fits);

// The columns of the rules tab that a rule can need, by their names in a rule (see below).
const CELL_TITLES = { courses: "Courses", instructors: "Instructors", rooms: "Rooms", slots: "Time Slots", with: "With", value: "Value", limit: "Limit" };

// ruleTypes: the rules a rules tab may use (RULES in rules/scheduling.js): { name: { needs, with, value } }, where
// "needs" lists the cells the rule cannot do without, "with" says what kind of thing its With cell picks, and
// "value" is "time" if its Value is a time of day.
// Returns { data, warnings }. Throws on problems that make the inputs unusable.
//
// data:
//   courses:     [{ name, instructors: [i], enrollment, labels, rooms: Set of r, slots: Set of t, final, note }]
//                                                  final: null, "slot", or an exam period { day, start, end, text }
//   rooms:       [{ name, capacity, labels, slots: Set of t }]
//   slots:       [{ name, days: ["M", "W"], daysText, start, end, labels, rooms: Set of r, final }]
//                                                  start, end: minutes after midnight
//   instructors: [{ name, labels, courses: [c] }]
//   rules:       [{ row, type, text, courses, instructors, rooms, slots, with, value, limit, priority, tolerance, off, note }]
//                                                  courses, instructors, rooms, slots, with: lists of indices,
//                                                  or null where the cell is blank
//   previous:    [{ c, r, t, lock, weight, published, where }]   the schedule tab: course c was in room r at
//                                                  slot t (-1: a room or slot that is no longer listed);
//                                                  where: the room and slot as written there
export function buildData(tables, ruleTypes) {
    for (const required of ["courses", "rooms", "time slots"]) {
        if (!tables[required]?.length) throw new Error(`Missing or empty table: ${required}`);
    }
    const warnings = [];

    const rooms = tables.rooms.filter((row) => text(row, "room")).map((row) => ({
        name: text(row, "room"),
        capacity: number(row, "capacity", text(row, "room")),
        labels: labelList(row.labels),
        row,
    }));
    unique(rooms.map((room) => room.name), "Room");

    const slots = tables["time slots"].filter((row) => text(row, "slot")).map((row) => {
        const name = text(row, "slot");
        const slot = {
            name,
            days: daysOf(text(row, "days"), name),
            daysText: text(row, "days").toUpperCase(),
            start: minutes(row.start),
            end: minutes(row.end),
            labels: labelList(row.labels),
            final: period(text(row, "final")),
            row,
        };
        if (slot.end <= slot.start) throw new Error(`${name}: End must be later than Start`);
        if (text(row, "final") && !slot.final) throw new Error(`${name}: Final must look like "Mon 19:30-22:00", not "${text(row, "final")}"`);
        return slot;
    });
    unique(slots.map((slot) => slot.name), "Time slot");

    const ignored = tables.courses.filter((row) => text(row, "course") && marked(row, "ignore")).map((row) => text(row, "course"));
    if (ignored.length) warnings.push(`Ignored: ${ignored.join(", ")}`);
    const courses = tables.courses.filter((row) => text(row, "course") && !marked(row, "ignore")).map((row) => {
        const name = text(row, "course");
        return {
            name,
            instructorNames: labelList(row.instructors),
            enrollment: number(row, "enrollment", name),
            labels: labelList(row.labels),
            final: period(text(row, "final")) ?? (marked(row, "final") ? "slot" : null),
            note: text(row, "note"),
            row,
        };
    });
    unique(courses.map((course) => course.name), "Course");

    // Instructors are the names in the courses table. The instructors table only adds labels to them.
    const labelsOf = new Map((tables.instructors ?? []).map((row) => [text(row, "instructor").toLowerCase(), labelList(row.labels)]));
    const instructors = [];
    const instructorIndex = new Map();
    courses.forEach((course, c) => {
        course.instructors = course.instructorNames.map((name) => {
            const key = name.toLowerCase();
            if (!instructorIndex.has(key)) {
                instructorIndex.set(key, instructors.length);
                instructors.push({ name, labels: labelsOf.get(key) ?? [], courses: [] });
            }
            const i = instructorIndex.get(key);
            instructors[i].courses.push(c);
            return i;
        });
        delete course.instructorNames;
    });
    for (const row of tables.instructors ?? []) {
        const name = text(row, "instructor");
        if (name && !instructorIndex.has(name.toLowerCase())) warnings.push(`instructors: "${name}" teaches no course in the courses table`);
    }

    // The things (by index) that an expression picks; null for a blank cell. Words that fit nothing are reported.
    const kinds = {
        courses: { things: courses, has: called, known: () => false, what: "course" },
        instructors: { things: instructors, has: called, known: () => false, what: "instructor" },
        rooms: { things: rooms, has: called, known: () => false, what: "room" },
        slots: { things: slots, has: slotHas, known: isDayOrTime, what: "time slot" },
    };
    function pick(kind, cell, where) {
        const { things, has, known, what } = kinds[kind];
        let tree;
        try { tree = parseExpression(cell); } catch (error) { throw new Error(`${where}: ${error.message}`); }
        if (tree === null) return null;
        const unknown = wordsOf(tree).filter((word) => !known(word) && !things.some((thing) => has(thing)(word)));
        if (unknown.length) warnings.push(`${where}: no ${what} is called or labeled ${unknown.map((word) => `"${word.text}"`).join(", ")}`);
        const picked = things.flatMap((thing, index) => (picks(tree, has(thing)) ? [index] : []));
        if (picked.length === 0 && unknown.length === 0) warnings.push(`${where}: "${String(cell).trim()}" picks no ${what}`);
        return picked;
    }
    const all = (things) => things.map((_, index) => index);

    for (const room of rooms) room.slots = new Set(pick("slots", room.row["time slots"], `rooms: Time Slots of ${room.name}`) ?? all(slots));
    for (const slot of slots) slot.rooms = new Set(pick("rooms", slot.row.rooms, `time slots: Rooms of ${slot.name}`) ?? all(rooms));
    for (const course of courses) {
        course.rooms = new Set(pick("rooms", course.row.rooms, `courses: Rooms of ${course.name}`) ?? all(rooms));
        course.slots = new Set(pick("slots", course.row["time slots"], `courses: Time Slots of ${course.name}`) ?? all(slots));
    }
    for (const thing of [...rooms, ...slots, ...courses]) delete thing.row;

    // A quick check for more classes than there are places for them, a place being a room at a time slot.
    // Courses with the same Rooms and Time Slots are counted together, the largest first. (It cannot see
    // everything: courses with other Rooms and Time Slots may want the same places.)
    const listed = (group) => group.slice(0, 3).map((course) => course.name).join(", ") + (group.length > 3 ? ` and ${group.length - 3} more` : "");
    for (const group of Map.groupBy(courses, (course) => `${[...course.rooms]} | ${[...course.slots]}`).values()) {
        const seats = [...group[0].rooms].flatMap((r) => [...group[0].slots]
            .filter((t) => rooms[r].slots.has(t) && slots[t].rooms.has(r)).map(() => rooms[r].capacity));  // the seats of each place
        for (const size of [...new Set(group.map((course) => course.enrollment))].sort((a, b) => b - a)) {
            const needing = group.filter((course) => course.enrollment >= size);
            const fitting = seats.filter((capacity) => capacity >= size).length;
            if (needing.length > fitting) {
                warnings.push(`courses: ${needing.length} courses with ${size} or more students (${listed(needing)}) have the same Rooms and ` +
                    `Time Slots, which give only ${fitting} places that big (a place is a room at a time slot)`);
                break;
            }
        }
    }
    for (const course of courses) {
        if (course.final === "slot" && ![...course.slots].some((t) => slots[t].final)) {
            warnings.push(`courses: ${course.name} has a final exam, but none of its time slots has an exam period (Final in the time slots table)`);
        }
    }

    const rules = [];
    (tables.rules ?? []).forEach((row, index) => {
        if (!text(row, "rule")) return;
        const where = `rules row ${index + 2}`;  // as numbered in the spreadsheet, where row 1 holds the column names
        const type = text(row, "rule").toLowerCase().replace(/\s+/g, " ");
        const kind = ruleTypes[type];
        if (!kind) throw new Error(`${where}: there is no rule called "${text(row, "rule")}"`);
        const optional = (column) => (text(row, column) === "" ? null : number(row, column, where));
        let value = null;
        if (text(row, "value") !== "") value = kind.value === "time" ? minutes(row.value) : number(row, "value", where);
        const shown = kind.value === "time" && value !== null ? clock(value) : text(row, "value");
        const rule = {
            row: index + 2,
            type,
            text: [text(row, "rule"), ...["courses", "instructors", "rooms", "time slots", "with"].map((column) => text(row, column)), shown,
                text(row, "limit")].filter((cell) => cell).join(" | "),
            courses: pick("courses", row.courses, `${where}, Courses`),
            instructors: pick("instructors", row.instructors, `${where}, Instructors`),
            rooms: pick("rooms", row.rooms, `${where}, Rooms`),
            slots: pick("slots", row["time slots"], `${where}, Time Slots`),
            with: kind.with ? pick(kind.with, row.with, `${where}, With`) : null,
            value,
            limit: optional("limit"),
            priority: optional("priority"),
            tolerance: optional("tolerance") ?? 0,
            off: marked(row, "off"),
            note: text(row, "note"),
        };
        for (const cell of kind.needs ?? []) {
            if (rule[cell] === null) throw new Error(`${where}: "${text(row, "rule")}" needs something in ${CELL_TITLES[cell]}`);
        }
        if (!kind.with && text(row, "with")) warnings.push(`${where}: "${text(row, "rule")}" does not use the With column`);
        rules.push(rule);
    });

    // The previous result. A course is recognized by its Original Course, which is its name in the courses table.
    const indexOf = (things) => new Map(things.map((thing, index) => [thing.name.toLowerCase(), index]));
    const courseIndex = indexOf(courses), roomIndex = indexOf(rooms), slotIndex = indexOf(slots);
    const previous = [];
    for (const row of tables.schedule ?? []) {
        const name = text(row, "original course") || text(row, "course");
        if (!name) continue;
        const lock = marked(row, "lock");
        const c = courseIndex.get(name.toLowerCase());
        if (c === undefined) {
            if (lock) warnings.push(`schedule: the locked course "${name}" is not in the courses table (row ignored)`);
            continue;
        }
        if (previous.some((p) => p.c === c)) throw new Error(`schedule: "${name}" is listed twice`);
        const r = roomIndex.get(text(row, "room").toLowerCase()) ?? -1;
        const t = slotIndex.get(text(row, "slot").toLowerCase()) ?? -1;
        if (lock && r < 0) throw new Error(`schedule: "${name}" is locked in room "${text(row, "room")}", which is not in the rooms table`);
        if (lock && t < 0) throw new Error(`schedule: "${name}" is locked in time slot "${text(row, "slot")}", which is not in the time slots table`);
        // A slot that kept its name but moved to other days would move a locked class without anyone noticing.
        if (lock && text(row, "days") && text(row, "days").toUpperCase() !== slots[t].daysText) {
            throw new Error(`schedule: "${name}" is locked in ${text(row, "slot")}, which was on ${text(row, "days")} and is now on ${slots[t].daysText}`);
        }
        previous.push({
            c, r, t, lock,
            weight: text(row, "change weight") === "" ? 1 : number(row, "change weight", `schedule: ${name}`),
            published: text(row, "course"),
            where: `${text(row, "room")}, ${text(row, "slot")}`,
        });
    }

    return { data: { courses, rooms, slots, instructors, rules, previous }, warnings };
}
