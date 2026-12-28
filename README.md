# satisfaculty-js

In-browser optimizer for (1) teaching assignments and (2) course scheduling, using HiGHS compiled to
WebAssembly. Each runs from a web page or from the command line.

- `src/lexmip.js` — integer-program container and the lexicographic solve loop, shared by both.
- `src/workbook.js` — puts a result into its tab of the chosen workbook, keeping the workbook's formatting.
- `index.html`, `site.css` — the site's front page and shared styles.
- `cu-aes/` — CU Boulder Aerospace only: converts the files the staff kept before into the standard tables.
- `test/` — hand-built cases with known answers, and solves of the examples.

Teaching assignments:

- `src/inputs.js` — reads the input spreadsheets (format documented at the top of the file).
- `src/assignment.js` — variables, constraints, and objectives.
- `rules/assignment.js` — the constraints and objectives, in order.
- `src/solve.js` — builds the model, solves, and tabulates the result.
- `teaching-assignments/` — the web page: choose the input spreadsheets, press Solve. `docs.html` there is
  the documentation for staff.
- `run/assign.js` — command-line run.
- `examples/anonymized-ay26-27/` — realistic example inputs with made-up names and course titles.

Course scheduling:

- `src/labels.js` — labels, and the expressions that pick things by name or label.
- `src/scheduling-inputs.js` — reads the input spreadsheets (format documented at the top of the file).
- `src/scheduling.js` — variables, constraints, and objectives.
- `rules/scheduling.js` — the constraints every schedule needs, and what each rule of the rules tab means.
- `src/scheduling-solve.js` — builds the model, solves, and tabulates the result.
- `course-scheduling/` — the web page, its solver worker, and `docs.html` for staff.
- `run/schedule.js` — command-line run.
- `examples/scheduling-example/` — a made-up example.
- `src/schedule-drawing.js`, `schedule-visualization/` — draw a schedule as a room-by-time grid.

```bash
npm install
npm test
node run/assign.js examples/anonymized-ay26-27/anonymized-ay26-27.xlsx
node run/schedule.js examples/scheduling-example/scheduling-example.xlsx --time-limit=30
```

A command-line run writes `assignments.csv` or `schedule.csv` and puts the result into its tab of the workbook
it was given, in place. Run it on a copy of an example workbook to keep the committed one unchanged.

Real faculty data must never be committed. Keep it in `data/`, which is gitignored.

## Deployment and library versions

Every push runs the tests (GitHub Actions); a push to `master` that passes is published with GitHub Pages.
The pages load HiGHS, SheetJS and pdfmake from the jsDelivr CDN at the exact versions in `package.json`, the same
ones the tests use. Dependabot opens a pull request when a new version appears; merging it updates the site.
