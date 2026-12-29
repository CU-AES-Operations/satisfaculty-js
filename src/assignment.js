// Teaching assignment: which faculty teach how many sections of which courses.
//
// Decision variables: y[f][c] = number of sections of course c taught by faculty f
// (an integer). One section of course c is worth c.tcPerSection teaching credits (TC).
//
// Input data (built from the spreadsheets by inputs.js):
//   faculty: [{ name, minTC, maxTC, preferences: { courseName: rank },
//               maxSemesterTC: { Fall, Spring } }]     this person's own cap on each semester (Infinity: none)
//   courses: [{ name, minTC, maxTC, tcPerSection, maxTCPerFaculty, semesters: ["Fall", "Spring"] }]
//   forced:  [{ faculty, course, sections }]
//   banned:  [{ faculty, course }]
//   limits:  [{ type: "offering" | "teaching" | "individual" | "preps", faculty, courses: [name], operator, limit }]
//                                                      faculty: who an individual or preps limit is about ("" otherwise)
//   locked:  [{ faculty, course, sections }]     faculty "" means the course is left untaught
//
// Constraints and objectives are small objects, as in satisfaculty:
//   constraint: { name, apply(model) }      adds rows or tightens variable bounds
//   objective:  { name, sense, terms(model) }  returns a linear expression

import { Problem } from "./lexmip.js";

export const UNRANKED = Infinity;  // rank of a course the faculty member did not list: worse than any rank
const EPS = 1e-4;                  // tolerance for TC arithmetic: thirds do not add up exactly

// Every rank worse than first choice that someone gave a course, worst first: e.g. [8, 7, 6, 5, 4, 3, 2].
export const ranksWorstFirst = (data) =>
    [...new Set(data.faculty.flatMap((person) => Object.values(person.preferences)))]
        .filter((rank) => rank > 1)
        .sort((a, b) => b - a);

export class AssignmentModel {
    constructor(data) {
        this.data = data;
        this.problem = new Problem();
        this.facultyIndex = new Map(data.faculty.map((f, i) => [f.name, i]));
        this.courseIndex = new Map(data.courses.map((c, i) => [c.name, i]));
        this.y = data.faculty.map((f) => data.courses.map((c) => {
            const maxSections = Math.round(c.maxTC / c.tcPerSection);
            const maxForOnePerson = Math.floor(c.maxTCPerFaculty / c.tcPerSection + EPS);
            return this.problem.addInteger(`${f.name} | ${c.name}`, 0, Math.min(maxSections, maxForOnePerson));
        }));
    }

    faculty(name) {
        if (!this.facultyIndex.has(name)) throw new Error(`Unknown faculty: ${name}`);
        return this.facultyIndex.get(name);
    }

    course(name) {
        if (!this.courseIndex.has(name)) throw new Error(`Unknown course: ${name}`);
        return this.courseIndex.get(name);
    }

    // TC taught by faculty f in the listed courses (default: all), as a linear expression.
    tc(f, courseIndices = this.data.courses.keys()) {
        return Array.from(courseIndices, (c) => [this.y[f][c], this.data.courses[c].tcPerSection]);
    }

    rank(f, c) {
        return this.data.faculty[f].preferences[this.data.courses[c].name] ?? UNRANKED;
    }
}

// ---------- Constraints ----------

// Each course gets between its minimum and maximum number of sections.
export const CoverCourses = () => ({
    name: "Cover courses",
    apply(m) {
        m.data.courses.forEach((course, c) => {
            const sections = m.data.faculty.map((_, f) => [m.y[f][c], 1]);
            m.problem.addConstraint(`Sections of ${course.name}`, sections,
                Math.round(course.minTC / course.tcPerSection), Math.round(course.maxTC / course.tcPerSection));
        });
    },
});

// Nobody teaches more than their own cap on a semester (maxSemesterTC), if they have one:
// 2 on both makes a 4 TC load 2 and 2, not 3 and 1. A year-long course counts half in each semester.
// A cap of 0 is for a semester the person is away (e.g. sabbatical): they teach nothing that touches it.
export const SemesterLoad = () => ({
    name: "Semester load",
    apply(m) {
        for (const semester of ["Fall", "Spring"]) {
            m.data.faculty.forEach((person, f) => {
                const terms = [];
                m.data.courses.forEach((course, c) => {
                    if (course.semesters.includes(semester)) {
                        terms.push([m.y[f][c], course.tcPerSection / course.semesters.length]);
                        // Away: also close the variable, so that a lock on it is reported (see Locked).
                        if (person.maxSemesterTC[semester] === 0) m.problem.vars[m.y[f][c]].hi = 0;
                    }
                });
                m.problem.addConstraint(`${semester} load of ${person.name}`, terms, -Infinity, person.maxSemesterTC[semester] + EPS);
            });
        }
    },
});

// Forced assignments: this person teaches at least this many sections of this course.
// A forced course is counted as that person's first choice, whatever they ranked it.
export const Forced = () => ({
    name: "Forced assignments",
    apply(m) {
        for (const { faculty, course, sections } of m.data.forced) {
            const f = m.faculty(faculty);
            m.problem.vars[m.y[f][m.course(course)]].lo = sections;
            m.data.faculty[f].preferences[course] = 1;
        }
    },
});

// Banned assignments: this person does not teach this course.
export const Banned = () => ({
    name: "Banned assignments",
    apply(m) {
        for (const { faculty, course } of m.data.banned) {
            m.problem.vars[m.y[m.faculty(faculty)][m.course(course)]].hi = 0;
        }
    },
});

// Locked assignments: rows of a previous result that the administrator marked to keep.
// This person teaches exactly this many sections of this course (at whatever rank they gave it).
// A locked row with no person keeps the course untaught: nobody teaches any section of it.
// Listed after the other constraints, so a lock that they forbid is reported rather than obeyed.
export const Locked = () => ({
    name: "Locked assignments",
    apply(m) {
        for (const { faculty, course, sections } of m.data.locked) {
            const c = m.course(course);
            const people = faculty ? [m.faculty(faculty)] : m.data.faculty.keys();
            for (const f of people) {
                const y = m.problem.vars[m.y[f][c]];
                if (sections < y.lo || sections > y.hi) {
                    throw new Error(`Locked: ${m.data.faculty[f].name} cannot teach ${sections} section(s) of ${course}; ` +
                        `the other rules allow ${y.lo} to ${y.hi}`);
                }
                y.lo = sections;
                y.hi = sections;
            }
        }
    },
});

const bounds = (operator, limit) => ({
    "<=": [-Infinity, limit + EPS],
    ">=": [limit - EPS, Infinity],
    "==": [limit - EPS, limit + EPS],
})[operator];

// Total TC offered across a group of courses, e.g. "taught exactly once per year".
export const OfferingLimit = (courses, operator, limit) => ({
    name: `Offer ${operator} ${limit} TC of ${courses.join(", ")}`,
    apply(m) {
        const cs = courses.map((name) => m.course(name));
        const terms = m.data.faculty.flatMap((_, f) => m.tc(f, cs));
        m.problem.addConstraint(this.name, terms, ...bounds(operator, limit));
    },
});

// TC that any one person teaches across a group of courses.
export const TeachingLimit = (courses, operator, limit) => ({
    name: `Each person teaches ${operator} ${limit} TC of ${courses.join(", ")}`,
    apply(m) {
        const cs = courses.map((name) => m.course(name));
        m.data.faculty.forEach((person, f) => {
            m.problem.addConstraint(`${this.name}: ${person.name}`, m.tc(f, cs), ...bounds(operator, limit));
        });
    },
});

// TC that one named person teaches across a group of courses.
export const IndividualLimit = (faculty, courses, operator, limit) => ({
    name: `${faculty} teaches ${operator} ${limit} TC of ${courses.join(", ")}`,
    apply(m) {
        const cs = courses.map((name) => m.course(name));
        m.problem.addConstraint(this.name, m.tc(m.faculty(faculty), cs), ...bounds(operator, limit));
    },
});

// How many different courses of a group one named person teaches (their preps): two sections of one course
// count once. For each course c of the group, teaches[c] is 1 if the person has a section of it and 0 if not:
//   teaches[c] <= y[f][c] <= (most sections one person can take) * teaches[c]
export const PrepsLimit = (faculty, courses, operator, limit) => ({
    name: `${faculty} teaches ${operator} ${limit} of the courses ${courses.join(", ")}`,
    apply(m) {
        const f = m.faculty(faculty);
        const teaches = courses.map((name) => {
            const y = m.y[f][m.course(name)];
            const t = m.problem.addInteger(`${faculty} teaches ${name}`, 0, 1);
            m.problem.addConstraint(`${faculty} teaches ${name}: only with a section`, [[t, 1], [y, -1]], -Infinity, 0);
            m.problem.addConstraint(`${faculty} teaches ${name}: no section without it`, [[y, 1], [t, -m.problem.vars[y].hi]], -Infinity, 0);
            return [t, 1];
        });
        m.problem.addConstraint(this.name, teaches, ...bounds(operator, limit));
    },
});

// The limits listed in the input spreadsheet.
export const Limits = () => ({
    name: "Limits on groups of courses",
    apply(m) {
        for (const { type, faculty, courses, operator, limit } of m.data.limits) {
            if (type === "offering") OfferingLimit(courses, operator, limit).apply(m);
            if (type === "teaching") TeachingLimit(courses, operator, limit).apply(m);
            if (type === "individual") IndividualLimit(faculty, courses, operator, limit).apply(m);
            if (type === "preps") PrepsLimit(faculty, courses, operator, limit).apply(m);
        }
    },
});

// ---------- Objectives ----------

// Minimize the total TC by which people are over their maximum or under their minimum.
// For each person:  minTC <= (TC taught) - over + under <= maxTC,  with over, under >= 0.
export const MinimizeLoadDeviation = () => ({
    name: "TC over or under each person's load",
    sense: "minimize",
    terms(m) {
        const terms = [];
        m.data.faculty.forEach((person, f) => {
            const over = m.problem.addContinuous(`over | ${person.name}`, 0, Infinity);
            const under = m.problem.addContinuous(`under | ${person.name}`, 0, Infinity);
            m.problem.addConstraint(`Load of ${person.name}`, [...m.tc(f), [over, -1], [under, 1]], person.minTC, person.maxTC);
            terms.push([over, 1], [under, 1]);
        });
        return terms;
    },
});

// Minimize the TC assigned at preference rank `rank`.
export const MinimizeRank = (rank) => ({
    name: rank === UNRANKED ? "TC in unranked courses" : `TC in choice #${rank}`,
    sense: "minimize",
    terms(m) {
        const terms = [];
        m.data.faculty.forEach((_, f) => {
            m.data.courses.forEach((course, c) => {
                if (m.rank(f, c) === rank) terms.push([m.y[f][c], course.tcPerSection]);
            });
        });
        return terms;
    },
});
