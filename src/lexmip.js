// A minimal mixed-integer-program container and a lexicographic solver on top of HiGHS.
//
// A linear expression is an array of [variableIndex, coefficient] pairs,
// with each variable appearing at most once.

export class Problem {
    constructor() {
        this.vars = [];  // { name, lo, hi, integer }   lo <= v <= hi
        this.rows = [];  // { name, terms, lo, hi }   lo <= sum(coef * v) <= hi
    }

    addInteger(name, lo, hi) {
        this.vars.push({ name, lo, hi, integer: true });
        return this.vars.length - 1;
    }

    addContinuous(name, lo, hi) {
        this.vars.push({ name, lo, hi, integer: false });
        return this.vars.length - 1;
    }

    addConstraint(name, terms, lo, hi) {
        this.rows.push({ name, terms, lo, hi });
    }
}

const split = (terms) => ({ indices: terms.map((t) => t[0]), values: terms.map((t) => t[1]) });

// Optimize the objectives one at a time, in order. After each solve, a row is
// added that holds that objective at its optimum (within `tolerance`, a
// fraction), so later objectives can never make an earlier one worse.
//
// objectives: [{ name, sense: "minimize" | "maximize", terms, tolerance? }]
// options:    { timeLimit, onStage }
//     timeLimit: the seconds each objective may take (default: as long as it needs). An objective that runs
//                out of time keeps the best solution found by then and is held at that value. To make sure
//                there is one, each objective then starts from the solution of the one before.
//     onStage(stage, x): called as each objective finishes.
// Returns { x, stages: [{ name, value, seconds, optimal }] }. Throws if an objective ends with no solution.
export function lexicographicOptimize(highs, problem, objectives, log = () => {}, { timeLimit = Infinity, onStage = () => {} } = {}) {
    const n = problem.vars.length;
    const model = highs.createModel();
    try {
        model.options.set({ output_flag: false });
        if (timeLimit < Infinity) model.options.set({ time_limit: timeLimit });
        model.addVars(problem.vars.map((v) => v.lo), problem.vars.map((v) => v.hi));
        const allVars = { kind: "range", from: 0, to: n - 1 };
        const { integer, continuous } = highs.constants.variableType;
        model.changeColsIntegrality(allVars, Int32Array.from(problem.vars, (v) => (v.integer ? integer : continuous)));
        for (const row of problem.rows) model.addRow(row.lo, row.hi, split(row.terms));

        const stages = [];
        let x = null;
        for (const objective of objectives) {
            const minimize = objective.sense !== "maximize";
            const cost = new Float64Array(n);
            for (const [j, c] of objective.terms) cost[j] = c;
            model.changeColsCost(allVars, cost);
            model.changeObjectiveSense(minimize ? highs.constants.objectiveSense.minimize : highs.constants.objectiveSense.maximize);
            if (timeLimit < Infinity) {
                model.zeroAllClocks();  // the time limit is for this objective alone
                if (x) model.setSolution({ colValue: x });
            }

            const start = performance.now();
            model.run();
            const seconds = (performance.now() - start) / 1000;
            const status = model.getModelStatus();
            const optimal = status === highs.constants.modelStatus.optimal;
            const outOfTime = status === highs.constants.modelStatus.timeLimit &&
                model.info.get("primal_solution_status") === highs.constants.solutionStatus.feasible;
            if (!optimal && !outOfTime) {
                throw new Error(`"${objective.name}": solver status ${status} (7 = optimal, 8 = infeasible, 13 = out of time)`);
            }
            x = Array.from(model.getSolution().colValue, (value, j) => (problem.vars[j].integer ? Math.round(value) : value));
            const value = model.getObjectiveValue();
            stages.push({ name: objective.name, value, seconds, optimal });
            log(`${objective.name}: ${value.toFixed(3)}  (${seconds.toFixed(2)} s${optimal ? "" : ", out of time"})`);
            onStage(stages.at(-1), x);

            // Lock this objective before moving on.
            if (objective.terms.length > 0) {
                // The absolute part must be well above the solver's own tolerances (about 1e-6), or the
                // locks of several stages together can make a later stage infeasible. It must also be
                // smaller than the smallest step between two values of an objective.
                const slack = Math.abs(value) * (objective.tolerance ?? 0) + 1e-4;
                if (minimize) model.addRow(-Infinity, value + slack, split(objective.terms));
                else model.addRow(value - slack, Infinity, split(objective.terms));
            }
        }
        return { x, stages };
    } finally {
        model.dispose();
    }
}
