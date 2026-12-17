// Rules for teaching assignments: every constraint must hold; objectives are
// optimized in the order listed (loads first, then the worst choices first).
import {
    UNRANKED, ranksWorstFirst, CoverCourses, SemesterLoad, Unavailable, Forced, Banned, Limits, Locked, MinimizeLoadDeviation, MinimizeRank,
} from "../src/assignment.js";

export const constraints = [
    CoverCourses(),
    SemesterLoad(3),
    Unavailable(),
    Forced(),
    Banned(),
    Limits(),
    Locked(),  // last: it checks that the constraints above allow each lock
];

// The ranks to minimize come from the data, so any number of choices works:
// one objective for each rank that someone gave, from the worst down to second choice.
export const objectives = (data) => [
    MinimizeLoadDeviation(),
    MinimizeRank(UNRANKED),
    ...ranksWorstFirst(data).map((rank) => MinimizeRank(rank)),
];
