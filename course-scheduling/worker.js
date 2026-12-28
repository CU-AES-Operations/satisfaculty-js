// The solve, run in a worker: apart from the page, so that the page stays usable and can stop it.
//
// The page sends { tables, timeLimit }: the tables as read from the files, and the seconds each goal may take.
// This sends back { stage, rows, goals } as each goal is solved (see solveSchedule in src/scheduling-solve.js),
// and at the end { done: { rows, goals, stages } } or { error: message }.
import { buildData } from "../src/scheduling-inputs.js";
import { solveSchedule } from "../src/scheduling-solve.js";
import { RULES, constraints, objectives, renumbering } from "../rules/scheduling.js";

onmessage = async ({ data: { tables, timeLimit } }) => {
    try {
        // The solver comes from the jsDelivr CDN, at exactly the version listed in package.json.
        const versions = (await (await fetch("../package.json")).json()).dependencies;
        const cdn = `https://cdn.jsdelivr.net/npm/highs@${versions.highs}/build/`;
        const { default: loadHighs } = await import(cdn + "highs.mjs");
        const highs = await loadHighs({ locateFile: (file) => cdn + file });

        const { data } = buildData(tables, RULES);
        const done = solveSchedule(highs, data, constraints(data), objectives(data), () => {}, {
            timeLimit,
            renumber: renumbering(data),
            onStage: (stage, rows, goals) => postMessage({ stage, rows, goals }),
        });
        postMessage({ done });
    } catch (error) {
        postMessage({ error: error.message });
    }
};
