// Read the input spreadsheets and turn them into the data the model uses.
//
// Seven tables, each either a tab in a workbook or a file of its own (.xlsx or .csv).
// A table is recognized by its tab name or, in a file with a single tab, failing that, by its file name.
// In a workbook with several tabs, a tab whose name is not a table's (notes, say) is ignored:
//
//   faculty      Name, Min TC, Max TC, Max Fall, Max Spring
//                                                        (Max Fall, Max Spring: optional columns; the most TC the
//                                                         person teaches in that semester. Blank: no cap.
//                                                         0: the person is away that semester.
//                                                         DEPRECATED 2026-12-18: an Unavailable column ("Fall",
//                                                         "Spring", or "Fall and Spring") is still read as caps
//                                                         of 0, with a warning. Delete it after 2027-01-18.)
//   courses      Course, Min TC, Max TC, TC Per Split, Max TC per Faculty, Semester
//                                                        (Semester: "Fall", "Spring", or "Fall and Spring")
//   preferences  Faculty, Course, Rank                   (1 = first choice; ties share a rank;
//                                                         there may be any number of choices)
//   forced       Faculty, Course, Sections               (optional table)
//   banned       Faculty, Course                         (optional table)
//   limits       Type, Faculty, Courses, Operator, Limit (optional table; limits on a group of courses)
//                                                        Type "Offering": total TC offered in the group, e.g. == 1
//                                                        Type "Teaching": TC any one person teaches in the group
//                                                        Type "Individual": TC the person named in Faculty teaches
//                                                        in the group.
//                                                        Type "Preps": how many different courses of the group the
//                                                        person named in Faculty teaches (two sections of one
//                                                        course count once). Limit is then a number of courses.
//                                                        Faculty is blank for Offering and Teaching.
//                                                        Courses: names separated by ";"
//                                                        Operator: "at most", "at least", or "exactly"
//   assignments  Course, Faculty, Sections, Lock         (optional table: a previous result, as downloaded.
//                                                         A row with anything in its Lock column is kept as
//                                                         it is: that person teaches exactly that many
//                                                         sections, or, if the row has no faculty, the course
//                                                         stays untaught. Rows with a blank Lock are ignored.
//                                                         The page's workbook download keeps this tab up to
//                                                         date in the workbook that was chosen: see workbook.js.)
//
// Column names ignore capitalization and surrounding spaces. Extra columns (e.g. Notes) are ignored.
//
// Staff read about these tables in teaching-assignments/docs.html: keep that page in step with this file.

// The column names of the tables that staff fill in: what the blank template holds (see workbook.js).
export const COLUMNS = {
    faculty: ["Name", "Min TC", "Max TC", "Max Fall", "Max Spring"],
    courses: ["Course", "Min TC", "Max TC", "TC Per Split", "Max TC per Faculty", "Semester"],
    preferences: ["Faculty", "Course", "Rank"],
    forced: ["Faculty", "Course", "Sections"],
    banned: ["Faculty", "Course"],
    limits: ["Type", "Faculty", "Courses", "Operator", "Limit"],
};

// "preferences" comes first so that a file called faculty_preferences.csv is read as preferences,
// and "assignments" last so that a file called forced_assignments.csv is read as forced.
const TABLES = ["preferences", "forced", "banned", "limits", "courses", "faculty", "assignments"];
export const tableNamed = (name) => TABLES.find((t) => name.toLowerCase().includes(t));

// files: [{ name, bytes }]. XLSX is the SheetJS library. Returns { tableName: [rowObject, ...] }.
// named: which table a tab or file name stands for (scheduling has its own tables: see scheduling-inputs.js).
export function readTables(XLSX, files, named = tableNamed) {
    const tables = {};
    for (const file of files) {
        // Decode csv as UTF-8 ourselves so that accented names survive.
        const isCsv = file.name.toLowerCase().endsWith(".csv");
        const workbook = isCsv
            ? XLSX.read(new TextDecoder().decode(file.bytes), { type: "string" })
            : XLSX.read(file.bytes, { type: "array" });
        // Only a file with a single tab can be named after its table. Otherwise a workbook called
        // "assignments.xlsx" would have every tab that is not a table read as the assignments.
        const ownFile = workbook.SheetNames.length === 1;
        for (const sheetName of workbook.SheetNames) {
            const table = named(sheetName) ?? (ownFile ? named(file.name) : undefined);
            if (!table) continue;
            if (tables[table]) throw new Error(`Found the "${table}" table twice (second time in ${file.name})`);
            const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
            // Normalize column names: "  Min TC " -> "min tc"
            tables[table] = rows.map((row) =>
                Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), value])));
        }
    }
    return tables;
}

// Words rather than symbols, because a spreadsheet reads a cell starting with "=" as a formula.
const OPERATORS = { "at most": "<=", "at least": ">=", "exactly": "==" };

export const text = (row, column) => String(row[column] ?? "").trim();

export function number(row, column, where) {
    const value = Number(row[column]);
    if (text(row, column) === "" || Number.isNaN(value)) throw new Error(`${where}: "${column}" must be a number`);
    return value;
}

// TC values typed as 0.333333 are meant as thirds; make them exact so that three of them add up to 1.
const thirds = (value) => (Math.abs(value * 3 - Math.round(value * 3)) < 1e-4 ? Math.round(value * 3) / 3 : value);

const semesters = (s) => ["Fall", "Spring"].filter((semester) => s.toLowerCase().includes(semester.toLowerCase()));

// Returns { data, warnings }. Throws on problems that make the inputs unusable.
export function buildData(tables) {
    for (const required of ["faculty", "courses", "preferences"]) {
        if (!tables[required]?.length) throw new Error(`Missing or empty table: ${required}`);
    }
    const warnings = [];

    if (!("semester" in tables.courses[0])) throw new Error('The courses table needs a "Semester" column');
    const courses = tables.courses.filter((row) => text(row, "course")).map((row) => {
        const name = text(row, "course");
        return {
            name,
            minTC: number(row, "min tc", name),
            maxTC: number(row, "max tc", name),
            tcPerSection: thirds(number(row, "tc per split", name)),
            maxTCPerFaculty: thirds(number(row, "max tc per faculty", name)),
            semesters: semesters(text(row, "semester")),
        };
    });

    for (const column of ["Min TC", "Max TC"]) {
        if (!(column.toLowerCase() in tables.faculty[0])) throw new Error(`The faculty table needs a "${column}" column`);
    }
    // DEPRECATED 2026-12-18: the Unavailable column, replaced by a 0 in Max Fall or Max Spring. A semester named
    // there is still read as a cap of 0. Delete this after 2027-01-18 (see "Deprecated" in AGENTS.md).
    const away = (row, semester) => semesters(text(row, "unavailable")).includes(semester);
    if (tables.faculty.some((row) => text(row, "unavailable"))) {
        warnings.push('The "Unavailable" column of the faculty table is deprecated and will stop being read: ' +
            'enter 0 in "Max Fall" or "Max Spring" instead');
    }
    const faculty = tables.faculty.filter((row) => text(row, "name")).map((row) => {
        const name = text(row, "name");
        const cap = (semester) => {
            const column = `max ${semester.toLowerCase()}`;
            if (away(row, semester)) return 0;
            return text(row, column) === "" ? Infinity : number(row, column, name);
        };
        return {
            name,
            minTC: number(row, "min tc", name),
            maxTC: number(row, "max tc", name),
            maxSemesterTC: { Fall: cap("Fall"), Spring: cap("Spring") },
            preferences: {},
        };
    });
    for (const person of faculty) {
        const most = person.maxSemesterTC.Fall + person.maxSemesterTC.Spring;
        if (most < person.minTC) {
            warnings.push(`${person.name} has a Min TC of ${person.minTC}, but their Max Fall and Max Spring allow only ${most}`);
        }
    }

    const courseNames = new Set(courses.map((c) => c.name));
    const facultyByName = new Map(faculty.map((f) => [f.name, f]));
    const known = (row, table, facultyRequired = true) => {
        const f = text(row, "faculty"), c = text(row, "course");
        if (!f && !c) return false;  // blank row
        if ((f || facultyRequired) && !facultyByName.has(f)) warnings.push(`${table}: unknown faculty "${f}" (row ignored)`);
        else if (!courseNames.has(c)) warnings.push(`${table}: unknown course "${c}"${f ? " for " + f : ""} (row ignored)`);
        else return true;
        return false;
    };

    for (const row of tables.preferences) {
        if (known(row, "preferences")) {
            const where = `preferences: ${text(row, "faculty")}`;
            const rank = number(row, "rank", where);
            if (rank < 1) throw new Error(`${where}: "rank" must be 1 or more`);
            facultyByName.get(text(row, "faculty")).preferences[text(row, "course")] = rank;
        }
    }
    const forced = (tables.forced ?? []).filter((row) => known(row, "forced")).map((row) => ({
        faculty: text(row, "faculty"),
        course: text(row, "course"),
        sections: number(row, "sections", `forced: ${text(row, "faculty")}`),
    }));
    const banned = (tables.banned ?? []).filter((row) => known(row, "banned")).map((row) => ({
        faculty: text(row, "faculty"),
        course: text(row, "course"),
    }));
    // The locked rows of a previous result. A row with no faculty is a course that was left untaught.
    const locked = (tables.assignments ?? []).filter((row) => text(row, "lock") && known(row, "assignments", false)).map((row) => ({
        faculty: text(row, "faculty"),
        course: text(row, "course"),
        sections: text(row, "faculty") ? number(row, "sections", `assignments: ${text(row, "faculty")}`) : 0,
    }));

    const limits = (tables.limits ?? []).filter((row) => text(row, "courses")).map((row) => {
        const limit = {
            type: text(row, "type").toLowerCase(),
            faculty: text(row, "faculty"),
            courses: text(row, "courses").split(";").map((name) => name.trim()).filter((name) => name),
            operator: OPERATORS[text(row, "operator").toLowerCase()],
            limit: number(row, "limit", "limits"),
        };
        if (!["offering", "teaching", "individual", "preps"].includes(limit.type)) throw new Error(`limits: Type must be Offering, Teaching, Individual, or Preps, not "${text(row, "type")}"`);
        // Only an Individual or Preps limit is about one person. A name on another type would be silently ignored, so refuse it.
        const named = { individual: "an Individual", preps: "a Preps" }[limit.type];
        if (named && !facultyByName.has(limit.faculty)) throw new Error(`limits: unknown faculty "${limit.faculty}" for ${named} limit`);
        if (!named && limit.faculty) throw new Error(`limits: only an Individual or Preps limit names a faculty member ("${limit.faculty}")`);
        if (!limit.operator) throw new Error(`limits: Operator must be "at most", "at least", or "exactly", not "${text(row, "operator")}"`);
        for (const name of limit.courses) if (!courseNames.has(name)) throw new Error(`limits: unknown course "${name}"`);
        return limit;
    });

    return { data: { faculty, courses, forced, banned, limits, locked }, warnings };
}
