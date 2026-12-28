// Rules for course scheduling: every constraint must hold; the goals are optimized in the order of their Priority.
//
// A few constraints hold for every schedule. The rest of the rules are rows of the workbook's rules tab,
// and RULES says what each name that can be typed in its Rule column means.
import {
    AssignAllCourses, NoRoomOverlap, NoInstructorOverlap, Locked, NoOverlap, SameTime, SameTimeOfDay, TravelTime, FinalExams, Bound,
    Count, MinimizeMinutesAfter, RoomFill, MinimizeChanges, BackToBack, MinimizeBackToBack, MinimizeTeachingDaysOver, MinimizeEarlyAndLateDays,
} from "../src/scheduling.js";

const PASSING = 15;       // minutes needed between two classes that must not overlap
const BACK_TO_BACK = 30;  // two classes are back to back if the second starts at most this many minutes after the first ends

// A row of the rules tab, r, has: text (the row as typed), courses, instructors, rooms, slots, with (lists of
// indices, or null for a blank cell), value and limit (see scheduling-inputs.js).
// The classes that a row picks with its Courses, Instructors, Rooms and Time Slots cells:
const classes = (r) => ({ courses: r.courses, instructors: r.instructors, rooms: r.rooms, slots: r.slots });

// For each rule: make(r) gives a constraint, or a goal { name, sense, terms }. (A rule without make is not part of the solve.)
//   needs: the cells it cannot do without.   with: what its With cell picks.   value: "time" if its Value is a time of day.
export const RULES = {
    // The number of classes picked.
    "minimize": { make: (r) => Count(r.text, "minimize", classes(r)) },
    "maximize": { make: (r) => Count(r.text, "maximize", classes(r)) },
    "at most": { needs: ["limit"], make: (r) => Bound(Count(r.text, "minimize", classes(r)), "<=", r.limit) },
    "at least": { needs: ["limit"], make: (r) => Bound(Count(r.text, "maximize", classes(r)), ">=", r.limit) },
    "exactly": { needs: ["limit"], make: (r) => Bound(Count(r.text, "minimize", classes(r)), "==", r.limit) },

    // Courses and each other.
    "no overlap": { needs: ["courses"], make: (r) => NoOverlap(r.text, r.courses, PASSING) },
    "same time": { needs: ["courses"], make: (r) => SameTime(r.text, r.courses) },
    "same time of day": { needs: ["courses", "with"], with: "courses", make: (r) => SameTimeOfDay(r.text, r.courses, r.with) },
    "final exams": { needs: ["courses"], make: (r) => FinalExams(r.text, r.courses) },
    "back to back": { needs: ["courses"], make: (r) => BackToBack(r.text, r.courses, false, BACK_TO_BACK) },
    "back to back, same room": { needs: ["courses"], make: (r) => BackToBack(r.text, r.courses, true, BACK_TO_BACK) },

    // An instructor's week.
    "travel time": { needs: ["rooms", "with", "value"], with: "rooms", make: (r) => TravelTime(r.text, r.rooms, r.with, r.value) },
    "minimize back to back": { make: (r) => MinimizeBackToBack(r.text, r.instructors, BACK_TO_BACK) },
    "minimize teaching days over": { needs: ["value"], make: (r) => MinimizeTeachingDaysOver(r.text, r.instructors, r.value) },
    "minimize early and late days": { needs: ["slots", "with"], with: "slots",
        make: (r) => MinimizeEarlyAndLateDays(r.text, r.instructors, r.slots, r.with) },

    // The schedule as a whole.
    "minimize minutes after": { needs: ["value"], value: "time", make: (r) => MinimizeMinutesAfter(r.text, r.value, classes(r)) },
    "room fill": { needs: ["value"], make: (r) => RoomFill(r.text, r.value, classes(r)) },
    "minimize changes": { make: (r) => MinimizeChanges(r.text, false, classes(r)) },
    "minimize time changes": { make: (r) => MinimizeChanges(r.text, true, classes(r)) },

    // Not a rule about where classes go: it renames the result. The listed sections of a course swap names so
    // that the section numbers run from the earliest class to the latest (see scheduling-solve.js).
    "renumber sections": { needs: ["courses"] },
};

// The rows that are switched on, each as { constraint } or { goal }.
// A goal has a Priority. A goal with a Limit and no Priority is a constraint: it must reach that Limit.
function made(data) {
    return data.rules.filter((r) => !r.off && RULES[r.type].make).map((r) => {
        const rule = RULES[r.type].make(r);
        if (!rule.terms) {
            if (r.priority !== null) throw new Error(`rules row ${r.row}: this rule must hold, so it cannot have a Priority`);
            return { constraint: rule };
        }
        if (r.priority !== null) return { goal: { ...rule, priority: r.priority, tolerance: r.tolerance, row: r.row } };
        if (r.limit === null) throw new Error(`rules row ${r.row}: a goal needs a Priority, or a Limit that it must reach`);
        return { constraint: Bound(rule, rule.sense === "minimize" ? "<=" : ">=", r.limit) };
    });
}

export const constraints = (data) => [
    AssignAllCourses(),
    NoRoomOverlap(PASSING),
    NoInstructorOverlap(PASSING),
    ...made(data).flatMap((rule) => (rule.constraint ? [rule.constraint] : [])),
    Locked(),  // last: it checks that the inputs still allow each lock
];

// The goals, most important first. Goals with the same Priority are solved together (see scheduling-solve.js).
export const objectives = (data) => made(data).flatMap((rule) => (rule.goal ? [rule.goal] : [])).sort((a, b) => a.priority - b.priority);

// The groups of sections to renumber in the result: a list of courses for each "Renumber sections" row.
export const renumbering = (data) => data.rules.filter((r) => !r.off && r.type === "renumber sections").map((r) => r.courses);
