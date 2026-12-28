// Course scheduling: which room and which time slot each course meets in.
//
// Decision variables: x[c, r, t] = 1 if course c meets in room r at time slot t, and 0 if not.
// A variable exists only for a room and slot that the inputs allow the course (see ScheduleModel), so
// "this course needs a lab", "this room is free only then" and "this room is too small" need no constraints.
//
// Input data (built from the spreadsheets by scheduling-inputs.js, where it is described in full):
//   courses:     [{ name, instructors: [i], enrollment, rooms: Set of r, slots: Set of t, final }]
//   rooms:       [{ name, capacity, slots: Set of t }]
//   slots:       [{ name, days: ["M", "W"], start, end, rooms: Set of r, final }]     start, end: minutes after midnight
//   instructors: [{ name, courses: [c] }]
//   previous:    [{ c, r, t, lock, weight }]     where each course was in the previous schedule
//
// Constraints and objectives are small objects, as in assignment.js:
//   constraint: { name, apply(model) }         adds rows or tightens variable bounds
//   objective:  { name, sense, terms(model) }  returns a linear expression
//
// A linear expression is an array of [variable, coefficient] pairs (see lexmip.js).
//
// Many of them are about the classes that a filter picks. A filter is { courses, instructors, rooms, slots }:
// each a list of indices, or null for any. "A class" is one key: a course in a room at a time slot.

import { Problem } from "./lexmip.js";

const DAYS = ["M", "T", "W", "TH", "F"];

// ---------- Linear expressions ----------

// The sum of x over some keys.
const count = (keys) => keys.map((key) => [key.x, 1]);

// The sum of several expressions, with each variable appearing once.
export function sum(...expressions) {
    const total = new Map();
    for (const [variable, coefficient] of expressions.flat()) total.set(variable, (total.get(variable) ?? 0) + coefficient);
    return [...total].filter(([, coefficient]) => coefficient !== 0);
}

export const times = (factor, expression) => expression.map(([variable, coefficient]) => [variable, factor * coefficient]);

// ---------- The model ----------

export class ScheduleModel {
    constructor(data) {
        this.data = data;
        this.problem = new Problem();
        // One key { c, r, t, x } for each place a course may meet, x being the index of its variable:
        // the course's Rooms pick room r and its Time Slots pick slot t, the room may be used in that slot,
        // and the room has a seat for everyone enrolled.
        this.keys = [];
        this.keysOf = data.courses.map(() => []);  // the keys of each course
        data.courses.forEach((course, c) => {
            for (const r of course.rooms) {
                for (const t of course.slots) {
                    const room = data.rooms[r], slot = data.slots[t];
                    if (room.slots.has(t) && slot.rooms.has(r) && course.enrollment <= room.capacity) {
                        const key = { c, r, t, x: this.problem.addInteger(`${course.name} | ${room.name} | ${slot.name}`, 0, 1) };
                        this.keys.push(key);
                        this.keysOf[c].push(key);
                    }
                }
            }
            if (this.keysOf[c].length === 0) {
                const bigEnough = [...course.rooms].filter((r) => data.rooms[r].capacity >= course.enrollment).length;
                throw new Error(`${course.name} has nowhere to meet. Its Rooms pick ${course.rooms.size} room(s), ${bigEnough} of them with ` +
                    `${course.enrollment} seats or more, and its Time Slots pick ${course.slots.size} slot(s); no such room can be used in such a slot`);
            }
        });
        this.clashing = new Map();
    }

    // The keys of the classes that a filter picks. A course counts for the instructors listed if one of
    // them teaches it.
    classes({ courses = null, instructors = null, rooms = null, slots = null }) {
        const within = (list) => (list === null ? { has: () => true } : new Set(list));
        const C = within(courses), I = within(instructors), R = within(rooms), T = within(slots);
        return this.keys.filter((key) => C.has(key.c) && R.has(key.r) && T.has(key.t) &&
            (instructors === null || this.data.courses[key.c].instructors.some((i) => I.has(i))));
    }

    // 1 if course c meets in slot t, in any room (or, given r, in that room): an expression.
    inSlot(c, t, r = null) {
        return count(this.keysOf[c].filter((key) => key.t === t && (r === null || key.r === r)));
    }

    // 1 if course c meets on that day.
    onDay(c, day) {
        return count(this.keysOf[c].filter((key) => this.data.slots[key.t].days.includes(day)));
    }

    // Sets of time slots that are all in session at one moment: the moment a slot starts, on one of its days.
    // A slot counts as in session until `passing` minutes after it ends, so that classes that must not
    // overlap also have that long between them. Any two slots that clash are together in at least one set.
    clashes(passing) {
        if (!this.clashing.has(passing)) {
            const sets = new Map();
            for (const day of DAYS) {
                for (const starting of this.data.slots.filter((slot) => slot.days.includes(day))) {
                    const set = this.data.slots.flatMap((slot, t) =>
                        (slot.days.includes(day) && slot.start <= starting.start && slot.end + passing > starting.start ? [t] : []));
                    sets.set(set.join(), set);
                }
            }
            this.clashing.set(passing, [...sets.values()]);
        }
        return this.clashing.get(passing);
    }

    // At most one of these classes at any moment: for each set of clashing slots, sum of x over the keys in it <= 1.
    atMostOneAtATime(name, keys, passing) {
        const inSlot = new Map();
        for (const key of keys) inSlot.set(key.t, (inSlot.get(key.t) ?? []).concat(key));
        const written = new Set();
        for (const set of this.clashes(passing)) {
            const together = set.flatMap((t) => inSlot.get(t) ?? []);
            const row = together.map((key) => key.x).join();
            if (together.length > 1 && !written.has(row)) this.problem.addConstraint(name, count(together), -Infinity, 1);
            written.add(row);
        }
    }

    // Pairs of slots [t1, t2] on the same days, where t2 starts when t1 ends or up to `gap` minutes later.
    backToBack(gap) {
        const pairs = [];
        this.data.slots.forEach((first, t1) => this.data.slots.forEach((second, t2) => {
            if (first.days.join() === second.days.join() && second.start >= first.end && second.start <= first.end + gap) pairs.push([t1, t2]);
        }));
        return pairs;
    }

    // A new 0/1 variable that is 1 exactly when a and b are both 1 (a, b: expressions worth 0 or 1).
    both(name, a, b) {
        const y = this.problem.addInteger(name, 0, 1);
        this.problem.addConstraint(name, sum(a, [[y, -1]]), 0, Infinity);       // y <= a
        this.problem.addConstraint(name, sum(b, [[y, -1]]), 0, Infinity);       // y <= b
        this.problem.addConstraint(name, sum(a, b, [[y, -1]]), -Infinity, 1);   // y >= a + b - 1
        return y;
    }

    // A new 0/1 variable that is 1 exactly when at least one of the expressions is 1 (each worth 0 or 1).
    any(name, expressions) {
        const y = this.problem.addInteger(name, 0, 1);
        for (const e of expressions) this.problem.addConstraint(name, sum(e, [[y, -1]]), -Infinity, 0);  // y >= e
        this.problem.addConstraint(name, sum(...expressions, [[y, -1]]), 0, Infinity);                   // y <= sum of them
        return y;
    }

    // The exam period of a class: the course's own, or its time slot's. null if it has none.
    examPeriod(key) {
        const course = this.data.courses[key.c];
        return course.final === "slot" ? this.data.slots[key.t].final : course.final;
    }

    // The schedule in a solution x: for each course, its key with x = 1.
    schedule(x) {
        return this.keysOf.map((keys) => keys.find((key) => x[key.x] === 1));
    }
}

// ---------- Constraints that every schedule needs ----------

// Every course meets exactly once: for each course, the sum of x over its rooms and slots is 1.
export const AssignAllCourses = () => ({
    name: "Every course meets once",
    apply(m) {
        m.data.courses.forEach((course, c) => m.problem.addConstraint(`Assign ${course.name}`, count(m.keysOf[c]), 1, 1));
    },
});

// A room holds one class at a time.
export const NoRoomOverlap = (passing) => ({
    name: "One class in a room at a time",
    apply(m) {
        m.data.rooms.forEach((room, r) => m.atMostOneAtATime(`Room ${room.name}`, m.classes({ rooms: [r] }), passing));
    },
});

// An instructor teaches one class at a time.
export const NoInstructorOverlap = (passing) => ({
    name: "One class for an instructor at a time",
    apply(m) {
        m.data.instructors.forEach((person, i) => m.atMostOneAtATime(`Instructor ${person.name}`, m.classes({ instructors: [i] }), passing));
    },
});

// Locked rows of the previous schedule stay where they were: x = 1 for that course's room and slot.
// Listed after the other constraints, so a lock that the inputs no longer allow is reported.
export const Locked = () => ({
    name: "Locked classes",
    apply(m) {
        for (const { c, r, t } of m.data.previous.filter((was) => was.lock)) {
            const key = m.keysOf[c].find((k) => k.r === r && k.t === t);
            if (!key) {
                throw new Error(`Locked: ${m.data.courses[c].name} can no longer meet in ${m.data.rooms[r].name} at ${m.data.slots[t].name} ` +
                    "(check its Rooms, Time Slots and Enrollment, and the room's capacity)");
            }
            m.problem.vars[key.x].lo = 1;
        }
    },
});

// ---------- Constraints from the rules tab ----------

// The listed courses do not overlap, e.g. because the same students take them.
export const NoOverlap = (name, courses, passing) => ({
    name,
    apply(m) { m.atMostOneAtATime(name, m.classes({ courses }), passing); },
});

// The listed courses meet in the same time slot: for each slot, the first is in it exactly when each other is.
export const SameTime = (name, courses) => ({
    name,
    apply(m) {
        const [first, ...others] = courses;
        for (const other of others) {
            m.data.slots.forEach((_, t) => {
                const difference = sum(m.inSlot(first, t), times(-1, m.inSlot(other, t)));
                if (difference.length) m.problem.addConstraint(name, difference, 0, 0);
            });
        }
    },
});

// Each of the courses meets at a time of day when at least one of the others (e.g. its labs) meets,
// on whatever day: a student free for the lecture is then free for a lab, and the other way round.
export const SameTimeOfDay = (name, courses, others) => ({
    name,
    apply(m) {
        const { slots } = m.data;
        const otherClasses = m.classes({ courses: others });
        for (const c of courses) {
            slots.forEach((slot, t) => {
                const here = m.inSlot(c, t);
                if (here.length === 0) return;
                const then = otherClasses.filter((key) => slot.start < slots[key.t].end && slots[key.t].start < slot.end);
                m.problem.addConstraint(name, sum(here, times(-1, count(then))), -Infinity, 0);  // here <= others then
            });
        }
    },
});

// An instructor needs `gap` minutes to get between the two groups of rooms: classes of theirs on the same
// day, one in each group, do not start less than that long after the other ends.
export const TravelTime = (name, rooms, otherRooms, gap) => ({
    name,
    apply(m) {
        const { slots } = m.data;
        const soonAfter = (a, b) => a.days.some((day) => b.days.includes(day)) && b.start >= a.end && b.start < a.end + gap;
        const bySlot = (keys) => Map.groupBy(keys, (key) => key.t);
        m.data.instructors.forEach((_, i) => {
            const here = bySlot(m.classes({ instructors: [i], rooms })), there = bySlot(m.classes({ instructors: [i], rooms: otherRooms }));
            for (const [t1, keys1] of here) {
                for (const [t2, keys2] of there) {
                    if (soonAfter(slots[t1], slots[t2]) || soonAfter(slots[t2], slots[t1])) {
                        m.problem.addConstraint(name, sum(count(keys1), count(keys2)), -Infinity, 1);
                    }
                }
            }
        });
    },
});

// Among the listed courses that have a final exam: at most two exams on one day, and no two at the same time.
export const FinalExams = (name, courses) => ({
    name,
    apply(m) {
        const exams = m.classes({ courses }).map((key) => ({ key, period: m.examPeriod(key) })).filter((exam) => exam.period);
        for (const [, onDay] of Map.groupBy(exams, (exam) => exam.period.day)) {
            m.problem.addConstraint(name, count(onDay.map((exam) => exam.key)), -Infinity, 2);
            // Any two exams that overlap are both in session when the later of them starts.
            for (const start of new Set(onDay.map((exam) => exam.period.start))) {
                const then = onDay.filter((exam) => exam.period.start <= start && start < exam.period.end);
                if (then.length > 1) m.problem.addConstraint(name, count(then.map((exam) => exam.key)), -Infinity, 1);
            }
        }
    },
});

// A goal made into a requirement: its value must be at most ("<="), at least (">=") or exactly ("==") the limit.
export const Bound = (goal, operator, limit) => ({
    name: goal.name,
    apply(m) {
        const terms = goal.terms(m);
        const [lo, hi] = { "<=": [-Infinity, limit], ">=": [limit, Infinity], "==": [limit, limit] }[operator];
        if (terms.length > 0) m.problem.addConstraint(goal.name, terms, lo, hi);
        else if (lo > 0 || hi < 0) throw new Error(`${goal.name}: nothing can count toward this, so it cannot be met`);
    },
});

// ---------- Objectives ----------

// The number of classes that a filter picks.
export const Count = (name, sense, filter) => ({
    name,
    sense,
    terms: (m) => count(m.classes(filter)),
});

// Minimize the minutes of class after a time of day, added up over the days of the week.
export const MinimizeMinutesAfter = (name, time, filter) => ({
    name,
    sense: "minimize",
    terms(m) {
        const { slots } = m.data;
        return m.classes(filter).filter((key) => slots[key.t].end > time)
            .map((key) => [key.x, (slots[key.t].end - time) * slots[key.t].days.length]);
    },
});

// Fill rooms to a target fraction: minimize the sum over classes of (enrollment / capacity - target)^2.
export const RoomFill = (name, target, filter) => ({
    name,
    sense: "minimize",
    terms(m) {
        return m.classes(filter).map((key) => [key.x, (m.data.courses[key.c].enrollment / m.data.rooms[key.r].capacity - target) ** 2]);
    },
});

// Minimize the classes that are not where they were in the previous schedule (with timeOnly: not when
// they were). Each counts by its Change Weight. A course that was not in the previous schedule counts as changed.
export const MinimizeChanges = (name, timeOnly, filter) => ({
    name,
    sense: "minimize",
    terms(m) {
        const previous = new Map(m.data.previous.map((was) => [was.c, was]));
        return m.classes(filter).flatMap((key) => {
            const was = previous.get(key.c);
            const same = was && key.t === was.t && (timeOnly || key.r === was.r);
            return same ? [] : [[key.x, was ? was.weight : 1]];
        }).filter(([, weight]) => weight !== 0);
    },
});

// Maximize the pairs of the listed courses that meet back to back (see backToBack; with sameRoom: in one room).
export const BackToBack = (name, courses, sameRoom, gap) => ({
    name,
    sense: "maximize",
    terms(m) {
        const terms = [];
        const rooms = sameRoom ? m.data.rooms.map((_, r) => r) : [null];
        for (const [t1, t2] of m.backToBack(gap)) {
            for (const first of courses) {
                for (const second of courses) {
                    for (const r of rooms) {
                        const a = m.inSlot(first, t1, r), b = m.inSlot(second, t2, r);
                        if (first !== second && a.length && b.length) terms.push([m.both(name, a, b), 1]);
                    }
                }
            }
        }
        return terms;
    },
});

// Minimize the pairs of classes that an instructor teaches back to back.
export const MinimizeBackToBack = (name, instructors, gap) => ({
    name,
    sense: "minimize",
    terms(m) {
        const terms = [];
        const pairs = m.backToBack(gap);
        m.data.instructors.forEach((person, i) => {
            if (instructors !== null && !instructors.includes(i)) return;
            for (const first of person.courses) {
                for (const second of person.courses) {
                    if (first === second) continue;
                    for (const [t1, t2] of pairs) {
                        const a = m.inSlot(first, t1), b = m.inSlot(second, t2);
                        if (a.length && b.length) terms.push([m.both(name, a, b), 1]);
                    }
                }
            }
        });
        return terms;
    },
});

// Minimize, over the instructors, (the days they teach beyond `threshold`) squared.
export const MinimizeTeachingDaysOver = (name, instructors, threshold) => ({
    name,
    sense: "minimize",
    terms(m) {
        const terms = [];
        m.data.instructors.forEach((person, i) => {
            if (instructors !== null && !instructors.includes(i)) return;
            // teaches[d] = 1 if the person has a class on day d, for the days they could have one.
            const teaches = DAYS.flatMap((day) => {
                const classes = person.courses.map((c) => m.onDay(c, day)).filter((e) => e.length);
                return classes.length ? [m.any(`${person.name} teaches on ${day}`, classes)] : [];
            });
            const days = teaches.map((y) => [y, 1]);
            // over[k] = 1 exactly when the person teaches on threshold + k days or more.
            // Weights 1, 3, 5, ... add up to the square: 1 day over costs 1, 2 days over cost 1 + 3 = 4.
            for (let k = 1; threshold + k <= teaches.length; k++) {
                const over = m.problem.addInteger(`${person.name} teaches ${threshold + k} days`, 0, 1);
                m.problem.addConstraint(name, [...days, [over, -(threshold + k)]], 0, Infinity);                 // days >= (threshold + k) over
                m.problem.addConstraint(name, [...days, [over, -teaches.length]], -Infinity, threshold + k - 1);  // days <= threshold + k - 1 unless over
                terms.push([over, 2 * k - 1]);
            }
        });
        return terms;
    },
});

// Minimize the days on which an instructor has both a class in the early slots and a class in the late slots.
export const MinimizeEarlyAndLateDays = (name, instructors, early, late) => ({
    name,
    sense: "minimize",
    terms(m) {
        const terms = [];
        const { slots } = m.data;
        m.data.instructors.forEach((person, i) => {
            if (instructors !== null && !instructors.includes(i)) return;
            for (const day of DAYS) {
                // For each course: 1 if it meets that day in one of the slots.
                const inSlots = (list) => person.courses
                    .map((c) => count(m.keysOf[c].filter((key) => slots[key.t].days.includes(day) && list.includes(key.t))))
                    .filter((e) => e.length);
                const earlyClasses = inSlots(early), lateClasses = inSlots(late);
                if (earlyClasses.length === 0 || lateClasses.length === 0) continue;
                const isEarly = m.any(`${person.name} early on ${day}`, earlyClasses);
                const isLate = m.any(`${person.name} late on ${day}`, lateClasses);
                terms.push([m.both(`${person.name} early and late on ${day}`, [[isEarly, 1]], [[isLate, 1]]), 1]);
            }
        });
        return terms;
    },
});
