// CU Boulder Aerospace only: convert the files of the Python satisfaculty package, as that department kept
// them, into the scheduling tables (see ../src/scheduling-inputs.js, which documents the format to use).
// Nothing outside this folder depends on the details here. It is for moving a semester over once; the rules
// in the department's optimize.py are translated by hand into a rules tab.
//
//   courses      Room Type and Force Room -> Rooms;  Slot Type and Force Time Slot -> Time Slots;
//                Instructor -> Instructors;  Has Final and Final Exam Slot Override -> Final
//   rooms        Room Type -> Labels;  Time Slots (or Allowed Time Slots), a list of slot names -> Time Slots
//   time slots   Slot Type -> Labels;  Final from the registrar's table (below)
//   schedule     a previous schedule.csv; a row is locked if its course has a mark in the courses' Locked column
//
// The registrar's final-exam table (final_exam_mapping.csv) gives an exam period for each start time of two
// groups of classes, "MWF" and "TTH", and for evening classes:
//   Meeting Group, Class Start, Final Slot, Final Day, Final Start, Final End

import { minutes, clock } from "../src/scheduling-inputs.js";

const text = (value) => String(value ?? "").trim();
const marked = (value) => ["true", "1", "1.0", "yes", "x"].includes(text(value).toLowerCase());
const names = (cell) => text(cell).split(";").map((name) => name.trim()).filter((name) => name);

// The registrar's group for a class, and the start time it is looked up by (null: any start in the evening).
function meetingGroup(days, start) {
    const are = (...list) => days.length === list.length && list.every((day) => days.includes(day));
    const within = (...list) => days.every((day) => list.includes(day));
    if (start >= 17 * 60 + 5 && (are("M") || are("M", "W"))) return ["M or MW Evening", null];
    if (start >= 17 * 60 + 5 && are("W")) return ["W Evening", null];
    if (start >= 17 * 60 && (are("T") || are("T", "TH"))) return ["T or TTH Evening", null];
    if (start >= 17 * 60 && are("TH")) return ["TH Evening", null];
    if (within("M", "W", "F") || days.length === 5) return ["MWF", start];
    if (within("T", "TH")) return ["TTH", start];
    return ["", null];
}

// The rows of final_exam_mapping.csv, whose lines starting with # are comments. XLSX is the SheetJS library.
export function readFinalExamMapping(XLSX, bytes) {
    const lines = new TextDecoder().decode(bytes).split(/\r?\n/).filter((line) => !line.startsWith("#"));
    const sheet = XLSX.read(lines.join("\n"), { type: "string", raw: true }).Sheets.Sheet1;
    return XLSX.utils.sheet_to_json(sheet, { defval: "" })
        .map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), value])));
}

// tables: { courses, rooms, "time slots", schedule } as read by readTables; mapping: the registrar's table (optional).
// Returns { tables, warnings } with the tables in the standard format.
export function convertPythonTables(tables, mapping = []) {
    const warnings = [];

    // Exam periods by their name ("MON-1930"), and the name for each (group, class start).
    const periods = new Map(), byMeeting = new Map();
    for (const row of mapping) {
        if (!text(row["final slot"])) continue;
        periods.set(text(row["final slot"]),
            `${text(row["final day"]).slice(0, 3)} ${clock(minutes(row["final start"]))}-${clock(minutes(row["final end"]))}`);
        if (text(row["meeting group"])) {
            const start = text(row["class start"]) === "" ? null : minutes(row["class start"]);
            byMeeting.set(`${text(row["meeting group"])} ${start}`, text(row["final slot"]));
        }
    }

    const slotType = new Map();
    const slots = (tables["time slots"] ?? []).filter((row) => text(row.slot)).map((row) => {
        slotType.set(text(row.slot), text(row["slot type"]));
        const days = text(row.days).toUpperCase().match(/TH|[MTWF]/g) ?? [];
        const [group, start] = meetingGroup(days, minutes(row.start));
        return {
            Slot: text(row.slot), Days: text(row.days), Start: clock(minutes(row.start)), End: clock(minutes(row.end)),
            Labels: text(row["slot type"]), Rooms: "", Final: periods.get(byMeeting.get(`${group} ${start}`)) ?? "",
        };
    });

    const roomTypes = new Map();
    const rooms = (tables.rooms ?? []).filter((row) => text(row.room)).map((row) => {
        roomTypes.set(text(row.room), names(row["room type"]));
        return {
            Room: text(row.room), Capacity: row.capacity, Labels: names(row["room type"]).join("; "),
            "Time Slots": names(row["time slots"] ?? row["allowed time slots"]).join(" || "),
        };
    });

    const locked = new Set();
    const courses = (tables.courses ?? []).filter((row) => text(row.course)).map((row) => {
        const name = text(row.course), room = text(row["force room"]), slot = text(row["force time slot"]);
        // The Python package needed a forced room or slot to be of the course's type as well.
        if (room && !(roomTypes.get(room) ?? []).includes(text(row["room type"]))) {
            warnings.push(`${name}: Force Room ${room} is not a ${text(row["room type"])} room`);
        }
        if (slot && slotType.get(slot) !== text(row["slot type"])) warnings.push(`${name}: Force Time Slot ${slot} is not a ${text(row["slot type"])} slot`);
        if (marked(row.locked)) locked.add(name);
        const override = text(row["final exam slot override"]);
        if (override && !periods.has(override)) warnings.push(`${name}: unknown Final Exam Slot Override ${override}`);
        return {
            Course: name, Instructors: text(row.instructor), Enrollment: row.enrollment, Labels: "",
            Rooms: room || text(row["room type"]), "Time Slots": slot || text(row["slot type"]),
            Final: periods.get(override) ?? (marked(row["has final"]) ? "x" : ""),
            Ignore: marked(row.ignore) ? "x" : "", Note: text(row.note),
        };
    });

    const schedule = (tables.schedule ?? []).filter((row) => text(row.course)).map((row) => ({
        Course: text(row.course), "Original Course": text(row["original course"]) || text(row.course),
        Room: text(row.room), Slot: text(row.slot), Days: text(row.days),
        Lock: locked.has(text(row["original course"]) || text(row.course)) ? "x" : "",
    }));

    return { tables: { courses, rooms, "time slots": slots, ...(schedule.length ? { schedule } : {}) }, warnings };
}
