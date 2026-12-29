// Small hand-built cases with known answers, one per rule.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import loadHighs from "highs";
import { solveAssignment, tcByRank, loadDifferences, toCSV } from "../src/solve.js";
import { constraints, objectives } from "../rules/assignment.js";

const highs = await loadHighs();

// A person who must teach exactly `tc`; a 1-TC-per-section course that needs exactly `tc`.
const person = (name, tc, more = {}) => ({
    name, minTC: tc, maxTC: tc, maxSemesterTC: { Fall: Infinity, Spring: Infinity }, preferences: {}, ...more,
});
const course = (name, tc, more = {}) => ({
    name, minTC: tc, maxTC: tc, tcPerSection: 1, maxTCPerFaculty: tc,
    semesters: ["Fall", "Spring"].filter((s) => name.includes(s)), ...more,
});

function solve({ faculty, courses, forced = [], banned = [], limits = [], locked = [] }) {
    const data = { faculty, courses, forced, banned, limits, locked };
    const result = solveAssignment(highs, data, constraints, objectives(data));
    return {
        ...result,
        value: (goal) => Math.round(result.stages.find((s) => s.name === goal).value * 1000) / 1000 + 0,  // + 0 turns -0 into 0
        teaches: (name) => result.rows.filter((r) => r.faculty === name).map((r) => r.course).sort(),
    };
}
const LOAD = "TC over or under each person's load";
const UNRANKED = "TC in unranked courses";

test("everyone gets their first choice when that is possible", () => {
    const r = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall A": 1, "Fall B": 2 } }), person("Bob", 1, { preferences: { "Fall B": 1, "Fall A": 2 } })],
        courses: [course("Fall A", 1), course("Fall B", 1)],
    });
    assert.deepEqual(r.teaches("Ann"), ["Fall A"]);
    assert.deepEqual(r.teaches("Bob"), ["Fall B"]);
    assert.deepEqual(tcByRank(r.rows), { 1: 2 });
    assert.equal(r.value(LOAD), 0);
});

test("the worst ranks are minimized first", () => {
    // Ann first-choice A leaves Bob with an unranked course; avoiding that costs Ann a 3rd choice.
    const r = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall A": 1, "Fall B": 3 } }), person("Bob", 1, { preferences: { "Fall A": 1 } })],
        courses: [course("Fall A", 1), course("Fall B", 1)],
    });
    assert.deepEqual(r.teaches("Ann"), ["Fall B"]);
    assert.deepEqual(r.teaches("Bob"), ["Fall A"]);
    assert.equal(r.value(UNRANKED), 0);
    assert.equal(r.value("TC in choice #3"), 1);
});

test("any number of choices works: a rank past 8 is still better than unranked and worse than the ranks before it", () => {
    const optional = (name) => course(name, 1, { minTC: 0 });
    // Ann teaches one course: her 2nd choice rather than her 10th.
    const tenth = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall A": 10, "Fall B": 2 } })],
        courses: [optional("Fall A"), optional("Fall B")],
    });
    assert.deepEqual(tenth.teaches("Ann"), ["Fall B"]);
    assert.equal(tenth.value("TC in choice #10"), 0);
    // Her 9th choice rather than a course she did not rank.
    const ninth = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall B": 9 } })],
        courses: [optional("Fall A"), optional("Fall B")],
    });
    assert.deepEqual(ninth.teaches("Ann"), ["Fall B"]);
    assert.equal(ninth.value(UNRANKED), 0);
});

test("a forced assignment is made and counts as a first choice", () => {
    const r = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall A": 1, "Fall B": 3 } }), person("Bob", 1, { preferences: { "Fall A": 1 } })],
        courses: [course("Fall A", 1), course("Fall B", 1)],
        forced: [{ faculty: "Ann", course: "Fall B", sections: 1 }],
    });
    assert.deepEqual(r.teaches("Ann"), ["Fall B"]);
    assert.deepEqual(tcByRank(r.rows), { 1: 2 });
});

test("a banned assignment is not made", () => {
    const r = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall A": 1, "Fall B": 3 } }), person("Bob", 1, { preferences: { "Fall A": 1 } })],
        courses: [course("Fall A", 1), course("Fall B", 1)],
        banned: [{ faculty: "Ann", course: "Fall B" }],
    });
    assert.deepEqual(r.teaches("Ann"), ["Fall A"]);
    assert.equal(r.value(UNRANKED), 1);
});

test("a person's own caps on Fall and Spring decide how 4 TC is split", () => {
    // Ann ranks the three Fall courses first. With no caps she teaches all three.
    const fall = { "Fall A": 1, "Fall B": 1, "Fall C": 1 };
    const courses = ["Fall A", "Fall B", "Fall C", "Spring D", "Spring E", "Spring F", "Spring G", "Spring H"].map((name) => course(name, 1));
    const split = (maxSemesterTC) => {
        const r = solve({ faculty: [person("Ann", 4, { preferences: fall, ...maxSemesterTC }), person("Bob", 4)], courses });
        assert.equal(r.value(LOAD), 0);
        return ["Fall", "Spring"].map((semester) => r.teaches("Ann").filter((c) => c.startsWith(semester)).length);
    };
    assert.deepEqual(split({}), [3, 1]);
    assert.deepEqual(split({ maxSemesterTC: { Fall: 2, Spring: 2 } }), [2, 2]);
    assert.deepEqual(split({ maxSemesterTC: { Fall: 1, Spring: Infinity } }), [1, 3]);
});

test("a cap of 0 keeps a person out of that semester", () => {
    const r = solve({
        faculty: [person("Ann", 1, { maxSemesterTC: { Fall: 0, Spring: Infinity }, preferences: { "Fall A": 1 } }), person("Bob", 1)],
        courses: [course("Fall A", 1), course("Spring B", 1)],
    });
    assert.deepEqual(r.teaches("Ann"), ["Spring B"]);
});

test("a year-long course is off limits to someone with a cap of 0 on either semester", () => {
    const r = solve({
        faculty: [person("Ann", 1, { maxSemesterTC: { Fall: Infinity, Spring: 0 } }), person("Bob", 1)],
        courses: [course("Fall and Spring Y", 1), course("Fall A", 1)],
    });
    assert.deepEqual(r.teaches("Ann"), ["Fall A"]);
});

test("a cap on a semester holds even when it leaves the person under their load", () => {
    // Ann's load is 4, all of it in the Fall. With no cap she takes it all.
    const courses = [course("Fall A", 4)];
    const free = solve({ faculty: [person("Ann", 4), person("Bob", 0)], courses });
    assert.equal(free.value(LOAD), 0);
    // Capped at 3 in the Fall she can take only 3, so Bob (load 0) takes 1.
    const r = solve({ faculty: [person("Ann", 4, { maxSemesterTC: { Fall: 3, Spring: Infinity } }), person("Bob", 0)], courses });
    assert.equal(r.loads.find((l) => l.faculty === "Ann").tc, 3);
    assert.equal(r.value(LOAD), 2);  // Ann 1 under, Bob 1 over
});

test("a year-long course counts half toward each semester", () => {
    // 4 TC of year-long teaching is 2 per semester, within Ann's cap of 2 on each.
    const r = solve({ faculty: [person("Ann", 4, { maxSemesterTC: { Fall: 2, Spring: 2 } }), person("Bob", 0)], courses: [course("Fall and Spring Y", 4)] });
    assert.equal(r.value(LOAD), 0);
});

test("load is the first goal: an overload is reported, not infeasible", () => {
    const r = solve({ faculty: [person("Ann", 1)], courses: [course("Fall A", 1), course("Spring B", 1)] });
    assert.equal(r.value(LOAD), 1);
    const [difference] = loadDifferences(r.loads);
    assert.deepEqual([difference.faculty, difference.tc, difference.difference], ["Ann", 2, 1]);
});

test("a load range is respected without counting as a deviation", () => {
    const r = solve({ faculty: [person("Ann", 0, { minTC: 1, maxTC: 3 })], courses: [course("Fall A", 1), course("Spring B", 1)] });
    assert.equal(r.value(LOAD), 0);
    assert.deepEqual(loadDifferences(r.loads), []);
});

test("an optional course is left untaught and listed with no faculty", () => {
    const r = solve({ faculty: [person("Ann", 1)], courses: [course("Fall A", 1), course("Fall Optional", 1, { minTC: 0 })] });
    assert.deepEqual(r.rows.find((row) => row.course === "Fall Optional"), { course: "Fall Optional", faculty: "", sections: 0, tc: 0, rank: "", lock: "" });
    assert.deepEqual(tcByRank(r.rows), { unranked: 1 });
    assert.match(toCSV(r.rows), /"Fall Optional","",0,0\.00,,\n/);
});

test("an offering limit makes exactly one of two optional courses run", () => {
    const optional = { minTC: 0 };
    const r = solve({
        faculty: [person("Ann", 0)],
        courses: [course("Fall X", 1, optional), course("Spring X", 1, optional)],
        limits: [{ type: "offering", courses: ["Fall X", "Spring X"], operator: "==", limit: 1 }],
    });
    assert.equal(r.rows.filter((row) => row.sections > 0).length, 1);
    assert.equal(r.value(LOAD), 1);  // without the limit nothing would be taught
});

test("a teaching limit caps what one person teaches across a group", () => {
    // Ann could cover both, but may teach at most 1 TC of the group, so Bob (load 0) takes one.
    const r = solve({
        faculty: [person("Ann", 2), person("Bob", 0)],
        courses: [course("Fall S", 1), course("Spring S", 1)],
        limits: [{ type: "teaching", courses: ["Fall S", "Spring S"], operator: "<=", limit: 1 }],
    });
    assert.equal(r.teaches("Ann").length, 1);
    assert.equal(r.teaches("Bob").length, 1);
    assert.equal(r.value(LOAD), 2);
});

test("an individual limit caps what one named person teaches across a group", () => {
    // Ann ranks S first and would take both of its sections. Limited to 1 TC of it, she shares it with Bob.
    const inputs = (limited) => ({
        faculty: [person("Ann", 2, { preferences: { "Fall S": 1 } }), person("Bob", 2)],
        courses: [course("Fall S", 2), course("Spring T", 2)],
        limits: [{ type: "individual", faculty: limited, courses: ["Fall S"], operator: "<=", limit: 1 }],
    });
    const sections = (r, name) => r.rows.find((row) => row.faculty === name && row.course === "Fall S")?.sections ?? 0;
    const r = solve(inputs("Ann"));
    assert.deepEqual([sections(r, "Ann"), sections(r, "Bob")], [1, 1]);
    assert.equal(r.value(LOAD), 0);
    // The same limit on Bob does not hold Ann back.
    assert.equal(sections(solve(inputs("Bob")), "Ann"), 2);
});

test("a preps limit caps how many different courses one named person teaches, not how many sections", () => {
    // Ann ranks S and T first and would take one section of each. Limited to one prep, she takes both sections
    // of one of them, and Bob takes both sections of the other.
    const inputs = (limits) => ({
        faculty: [person("Ann", 2, { preferences: { "Fall S": 1, "Fall T": 1 } }), person("Bob", 2, { preferences: { "Fall S": 2, "Fall T": 2 } })],
        courses: [course("Fall S", 2), course("Fall T", 2)],
        limits,
    });
    const sections = (r, name) => ["Fall S", "Fall T"].map((c) => r.rows.find((row) => row.faculty === name && row.course === c)?.sections ?? 0).sort();
    const r = solve(inputs([{ type: "preps", faculty: "Ann", courses: ["Fall S", "Fall T"], operator: "<=", limit: 1 }]));
    assert.deepEqual([sections(r, "Ann"), sections(r, "Bob")], [[0, 2], [0, 2]]);
    assert.equal(r.value(LOAD), 0);
    // At least two preps: she takes one section of each.
    assert.deepEqual(sections(solve(inputs([{ type: "preps", faculty: "Ann", courses: ["Fall S", "Fall T"], operator: ">=", limit: 2 }])), "Ann"), [1, 1]);
});

test("a course is split into sections, with a cap on what one person takes", () => {
    // 3 sections of 1 TC; nobody may take more than 2 TC of it.
    const r = solve({ faculty: [person("Ann", 3), person("Bob", 0)], courses: [course("Fall A", 3, { maxTCPerFaculty: 2 })] });
    assert.equal(r.rows.find((row) => row.faculty === "Ann").sections, 2);
    assert.equal(r.rows.find((row) => row.faculty === "Bob").sections, 1);
});

test("three sections of one third of a TC make exactly one TC", () => {
    const r = solve({ faculty: [person("Ann", 1)], courses: [course("Fall Seminar", 1, { tcPerSection: 1 / 3, maxTCPerFaculty: 1 })] });
    assert.equal(r.rows[0].sections, 3);
    assert.equal(r.value(LOAD), 0);
    assert.deepEqual(loadDifferences(r.loads), []);
});

test("a locked assignment is kept, at the rank the person gave it", () => {
    // Left alone, Ann takes B and Bob takes A (see "the worst ranks are minimized first").
    const r = solve({
        faculty: [person("Ann", 1, { preferences: { "Fall A": 1, "Fall B": 3 } }), person("Bob", 1, { preferences: { "Fall A": 1 } })],
        courses: [course("Fall A", 1), course("Fall B", 1)],
        locked: [{ faculty: "Bob", course: "Fall B", sections: 1 }],
    });
    assert.deepEqual(r.teaches("Bob"), ["Fall B"]);
    assert.deepEqual(r.teaches("Ann"), ["Fall A"]);
    assert.equal(r.value(UNRANKED), 1);  // unlike a forced assignment, it does not become a first choice
    assert.deepEqual(r.rows.map((row) => row.lock), ["", "x"]);  // the lock is carried into the result
});

test("a locked assignment is exactly that many sections", () => {
    // Left alone, Ann (load 3) takes all 3 sections.
    const r = solve({
        faculty: [person("Ann", 3), person("Bob", 0)],
        courses: [course("Fall A", 3)],
        locked: [{ faculty: "Ann", course: "Fall A", sections: 1 }],
    });
    assert.equal(r.rows.find((row) => row.faculty === "Ann").sections, 1);
    assert.equal(r.rows.find((row) => row.faculty === "Bob").sections, 2);
});

test("a locked untaught course stays untaught", () => {
    // Left alone, Ann would teach the optional course to make her load.
    const r = solve({
        faculty: [person("Ann", 1)],
        courses: [course("Fall Optional", 1, { minTC: 0 })],
        locked: [{ faculty: "", course: "Fall Optional", sections: 0 }],
    });
    assert.deepEqual(r.rows, [{ course: "Fall Optional", faculty: "", sections: 0, tc: 0, rank: "", lock: "x" }]);
    assert.equal(r.value(LOAD), 1);
});

test("a lock that another rule forbids is an error", () => {
    assert.throws(() => solve({
        faculty: [person("Ann", 1)],
        courses: [course("Fall A", 1)],
        banned: [{ faculty: "Ann", course: "Fall A" }],
        locked: [{ faculty: "Ann", course: "Fall A", sections: 1 }],
    }), /Locked: Ann cannot teach 1 section\(s\) of Fall A; the other rules allow 0 to 0/);
    // The same when Ann is away in the Fall (a cap of 0).
    assert.throws(() => solve({
        faculty: [person("Ann", 1, { maxSemesterTC: { Fall: 0, Spring: Infinity } })],
        courses: [course("Fall A", 1)],
        locked: [{ faculty: "Ann", course: "Fall A", sections: 1 }],
    }), /Locked: Ann cannot teach 1 section\(s\) of Fall A; the other rules allow 0 to 0/);
});
