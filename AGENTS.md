# Instructions for AI agents (and a quick orientation for people)

## What this is

Satisfaculty is a static web page, live at <https://satisfaculty.com>, that helps a university department
plan its teaching. Staff choose their spreadsheets, press Solve, and get a result. Everything runs in the
browser tab with the HiGHS solver compiled to WebAssembly: there is no server, no accounts, and no data
leaves the user's computer.

The planning has two steps, each with its own page and its own workbook:

1. **Teaching assignments** — which faculty teach which courses.
2. **Course scheduling** — which room and time slot each class gets. It replaces the Python package in
   [CU-AES-Operations/satisfaculty](https://github.com/CU-AES-Operations/satisfaculty), with two changes of
   design: courses, rooms, time slots and instructors carry **labels**, and anything that picks a set of them
   is a label expression (`Lecture && !BLDG N100`); and the rules are rows of a **rules tab** in the workbook
   instead of a Python script.

Both steps use **lexicographic optimization**: every constraint must hold, and the objectives are optimized
one at a time in priority order, each locked at its optimum before the next is solved. A lower-priority
objective can never make a higher one worse.

## How the code is organized

Both steps have the same shape, on top of the shared `src/lexmip.js`:

```
files -> src/inputs.js            -> data -> src/assignment.js + rules/assignment.js -> src/lexmip.js -> src/solve.js            -> page or CSV
files -> src/scheduling-inputs.js -> data -> src/scheduling.js + rules/scheduling.js -> src/lexmip.js -> src/scheduling-solve.js -> page or CSV
```

- `src/lexmip.js` — a minimal mixed-integer-program container (`Problem`) and `lexicographicOptimize`, the
  loop that sets an objective, solves, and adds a row locking the result. It knows nothing about teaching or
  scheduling. With a time limit, an objective that runs out keeps the best solution found.

Teaching assignments:

- `src/assignment.js` — the teaching-assignment model. The variables are `y[f][c]`, the number of sections
  of course `c` taught by faculty member `f`. Constraints and objectives are small objects
  (`{ name, apply(model) }` and `{ name, sense, terms(model) }`), in the style of the Python satisfaculty.
- `rules/assignment.js` — the list of constraints and the ordered list of objectives actually used.
  Faculty load comes first, then preference ranks from worst (unranked) to best.
- `src/inputs.js` — reads the standard spreadsheet tables (one workbook with a tab per table, or one file per
  table) and validates them. The table formats are documented at the top of the file.
- `src/solve.js` — builds the model, solves it, and turns the solution into rows for display and CSV.
- `teaching-assignments/index.html` — the teaching-assignments page: layout and a short script that calls the
  modules above.
- `teaching-assignments/docs.html` — the docs that staff read: the workflow with one workbook, and what goes
  in each tab. The page links to it from the input panel and from each table's card.
- `run/assign.js` — the same solve from the command line.
- `examples/anonymized-ay26-27/` — realistic example inputs with made-up names and course titles.

Course scheduling:

- `src/labels.js` — label lists and the expressions that pick things by name or label (`&&`, `||`, `!`, `*`).
- `src/scheduling-inputs.js` — reads the scheduling tables (courses, rooms, time slots, instructors, rules,
  and the schedule tab of a previous result) and validates them. The formats are documented at the top.
- `src/scheduling.js` — the scheduling model. The variables are `x[c, r, t]`: course `c` meets in room `r` at
  time slot `t`. A variable exists only where the inputs allow it, which replaces many constraints. The
  constraints and objectives are the same kind of small objects as in `src/assignment.js`.
- `rules/scheduling.js` — the constraints every schedule needs, and `RULES`: what each name that can be typed
  in the Rule column of the rules tab means.
- `src/scheduling-solve.js` — builds the model, solves it (goals of equal Priority as one stage), and turns
  the solution into rows; it also renumbers sections.
- `course-scheduling/index.html`, `worker.js`, `docs.html` — the page, the worker that runs the solve apart
  from the page (so that the page can show progress and stop it), and the docs that staff read.
- `run/schedule.js` — the same solve from the command line.
- `examples/scheduling-example/` — a made-up example workbook, and the same tables as csv files.

Shared:

- `src/workbook.js` — puts a result back into the workbook that was chosen, so that one workbook holds the
  inputs and the result. It edits the XML of the result's tab (assignments or schedule) directly, changing
  only cell values, so the staff's formatting, row order and other tabs survive (SheetJS alone would drop the
  formatting). It also makes the blank templates that the pages offer.
- `src/schedule-drawing.js` — draws a schedule as a room-by-time grid per day, as SVG, and makes a PNG or
  PDF file of the drawing (pdfmake draws the PDF from the SVG).
- `schedule-visualization/index.html` — draws a schedule file (csv, or a workbook's schedule tab) with that
  module, with SVG, PNG and PDF downloads. Its room order is CU AES's.
  It has no tests yet.
- `index.html`, `site.css` — the front page linking the three sections, and the styles every page shares.
- `version.js` — puts the deployed commit's date and id at the bottom of every page. The deploy workflow
  writes them to `version.txt`; a local copy shows "local copy".
- `cu-aes/` — CU Boulder Aerospace only: converts the files that department's staff kept before (the survey
  export for teaching assignments; the Python package's files for scheduling) into the standard tables. It is
  a temporary bridge and will be removed.
- `test/`, `cu-aes/inputs.test.js` and `cu-aes/scheduling.test.js` — tests (`npm test`).

## Rules

**Never commit real faculty data.** Names, preferences, loads, and survey responses stay in `data/`, which
is gitignored. Anything committed as an example or test fixture must be anonymized or made up. Before
committing, check that no real names have slipped into code, tests, comments, or example files.

**Keep it simple.** The people who maintain this are engineers, not web developers, and they read the
numerical code to check that it does what they intend.

- Plain JavaScript modules. No TypeScript, no framework, no bundler, no build step: the files in the repo are
  the files the browser runs.
- `src/lexmip.js`, `src/assignment.js` and `src/scheduling.js` must stay short and readable by someone who
  knows optimization but not JavaScript. Name things after the quantities in the formulation, and say in a comment what each
  constraint or objective means.
- Do not build features ahead of need. Make the smallest change that does what was asked, and do not add
  options, abstractions, or UI for things nobody has requested.
- Four-space indentation.

**Keep department-specific code out of the main code.** Anything that only makes sense for one department's
files or habits goes in that department's folder (`cu-aes/`), together with its tests, so that deleting the
folder removes it cleanly. The main code should work for any department that supplies the standard tables.

**Library versions in `package.json` must be exact** (no `^` or `~`). The pages read that file and load
HiGHS, SheetJS and pdfmake from the jsDelivr CDN at those versions, so the live site uses exactly what the
tests ran against. Do not write a version number into any page. Dependabot proposes updates.

**Keep the staff docs current.** `teaching-assignments/docs.html` and `course-scheduling/docs.html` are what
staff go by. In the same change as anything they would notice (a table or column, what a value means, a rule
or goal in `rules/`, the steps on the page, what a download contains), update that page. Keep it short and
in plain words: it describes the one-workbook workflow and what to type, not everything the reader accepts.
The column names of the input tables are also listed in `COLUMNS` in `src/inputs.js` and
`src/scheduling-inputs.js`, which the blank templates are made from; a test checks that the docs list every
column, and every rule of `rules/scheduling.js`.

**Test before committing.** Run `npm test`. Add a test with every change to the model or the readers: a
small hand-built case with a known answer is the preferred kind (see `test/model.test.js` and
`test/scheduling-model.test.js`).

**Pushing to `master` deploys.** GitHub Actions runs the tests and, if they pass, publishes the site to
satisfaculty.com. Treat a push to `master` as a release.

## Deprecated, to be deleted

**The faculty table's Unavailable column** was deprecated on 2026-12-18. A 0 in Max Fall or Max Spring does
the same thing. The column is still read, as caps of 0 and with a warning, so that older workbooks keep
working. If it is still there after **2027-01-18**, delete it completely and tell the user: everything
marked `DEPRECATED 2026-12-18` in `src/inputs.js`, `cu-aes/inputs.js`, `test/inputs.test.js` and
`cu-aes/inputs.test.js`. The staff docs no longer mention the column. Then remove this note.

## Course scheduling and the Python package

The scheduling rules were ported from the Python package above and from the private `aes-satisfaculty` repo,
whose `optimize.py` scripts were the rules of each semester. Two things differ on purpose: a class is "back
to back" with another if it starts within 30 minutes of the other ending (Python: the next slot of the same
Slot Type), and "Same time of day" also forbids a lecture time at which no lab can meet (Python left such
times free). Spring 2027 was checked against the Python run: with every class locked where Python had it,
each goal has the same value, except for back to back (and with one Same time of day rule off, for the
reason above).
