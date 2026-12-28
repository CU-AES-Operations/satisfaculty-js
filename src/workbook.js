// Put a result back into the workbook it came from, changing as little of the file as possible.
//
// An .xlsx file is a zip of XML files, one per tab. Writing a whole workbook with SheetJS would drop its
// formatting, so this edits the XML of the assignments tab directly and leaves every other part of the file
// exactly as it was. In the assignments tab it changes only the values of cells in the columns below, and
// only where the value is different: cell formatting, row order, other columns and other rows all stay.
//
//   Course, Faculty, Sections, TC, Rank, Lock    the result, as in the page's table
//   Changed                                      what this result changed in the row, compared with the tab
//                                                as it was: blank, "new", "was <previous faculty>",
//                                                or "was <n> sections"
//
// Rows are matched course by course:
//   1. a row whose person still teaches the course stays as it is;
//   2. the other people now teaching the course take over its other rows, top to bottom;
//   3. people left over get new rows under the course's last row, and rows left over are deleted.
// Rows whose course or faculty is not in the input tables are left alone.
//
// A workbook with no assignments tab gets one, with a conditional-formatting rule that highlights the rows
// that have something in Changed. That rule is ordinary Excel formatting: staff can restyle or delete it.

import { tableNamed, COLUMNS as INPUT_COLUMNS } from "./inputs.js";

export const COLUMNS = ["Course", "Faculty", "Sections", "TC", "Rank", "Lock", "Changed"];

// A blank workbook to start from, as the bytes of an .xlsx file: a tab for each input table, holding only
// its column names. It has no assignments tab: writeAssignments adds that, with its highlight.
// columns: { table: [column name] }. rows: { table: [{ column name: value }] } fills the tabs in (default: blank).
export function blankWorkbook(XLSX, columns = INPUT_COLUMNS, rows = {}) {
    const WIDE = ["Name", "Faculty", "Course", "Courses", "Instructors", "Labels", "Rooms", "Time Slots", "With", "Note"];
    const book = XLSX.utils.book_new();
    for (const [table, titles] of Object.entries(columns)) {
        const sheet = XLSX.utils.aoa_to_sheet([titles, ...(rows[table] ?? []).map((row) => titles.map((title) => row[title] ?? ""))]);
        // Wide enough for names and course titles.
        sheet["!cols"] = titles.map((title) => ({ wch: WIDE.includes(title) ? 45 : 18 }));
        XLSX.utils.book_append_sheet(book, sheet, table);
    }
    return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
}

// existing: [{ row, course, faculty, sections }]  the tab's rows, top to bottom (row = row number in the tab)
// solved:   [{ course, faculty, sections, ... }]  the rows of the result
// Returns { updates: [{ row, to, changed }], inserts: [{ after, to, changed }], deletes: [existing row] },
// where "to" is a solved row and "after" is the row number to insert below (null = bottom of the tab).
export function planRows(existing, solved, facultyNames) {
    const updates = [], inserts = [], deletes = [];
    const courses = [...new Set(solved.map((s) => s.course))];
    const ours = existing.filter((e) => courses.includes(e.course) && (e.faculty === "" || facultyNames.includes(e.faculty)));
    const firstFill = ours.length === 0;  // nothing to compare with, so nothing counts as changed
    for (const course of courses) {
        const free = ours.filter((e) => e.course === course);
        const left = [];
        for (const to of solved.filter((s) => s.course === course)) {
            const i = free.findIndex((e) => e.faculty === to.faculty);
            if (i < 0) { left.push(to); continue; }
            const [was] = free.splice(i, 1);
            updates.push({ row: was.row, to, changed: Number(was.sections) === to.sections ? "" : `was ${was.sections} section${Number(was.sections) === 1 ? "" : "s"}` });
        }
        const last = existing.filter((e) => e.course === course).at(-1);
        for (const to of left) {
            const was = free.shift();
            if (was) updates.push({ row: was.row, to, changed: `was ${was.faculty || "untaught"}` });
            else inserts.push({ after: last ? last.row : null, to, changed: firstFill ? "" : "new" });
        }
        deletes.push(...free);
    }
    return { updates, inserts, deletes };
}

const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const blank = (value) => value === undefined || value === null || String(value).trim() === "";
const same = (a, b) => (blank(a) && blank(b)) || String(a).trim() === String(b).trim() || (!blank(a) && !blank(b) && Number(a) === Number(b));

// A cell holding value, keeping the formatting (style) the cell had.
function cellXml(ref, style, value) {
    const open = `<c r="${ref}"` + (style ? ` s="${style}"` : "");
    if (blank(value)) return style ? open + "/>" : "";
    if (typeof value === "number") return `${open}><v>${value}</v></c>`;
    return `${open} t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
}

// XLSX is the SheetJS library; bytes is the workbook file; rows is the result (see solve.js).
// Returns { bytes, removed, warnings }: the updated file, the rows deleted from the tab as [{ course, faculty }],
// and what the person downloading it should be told.
export function writeAssignments(XLSX, bytes, rows, facultyNames) {
    const { decode_range, encode_range, encode_col, decode_col } = XLSX.utils;
    const zip = XLSX.CFB.read(bytes, { type: "array" });
    const part = (path) => zip.FileIndex[zip.FullPaths.findIndex((p) => p.replace(/^Root Entry\//, "") === path)];
    const read = (path) => new TextDecoder().decode(part(path).content);
    const write = (path, text) => {
        const content = new TextEncoder().encode(text);
        if (part(path)) Object.assign(part(path), { content, size: content.length });
        else XLSX.CFB.utils.cfb_add(zip, path, content);
    };

    // Find the assignments tab, or add an empty one.
    const book = XLSX.read(bytes, { type: "array" });
    let name = book.SheetNames.find((n) => tableNamed(n) === "assignments");
    let path;
    if (name) {
        const tag = read("xl/workbook.xml").match(/<sheet\b[^>]*>/g).find((t) => t.includes(`name="${escapeXml(name)}"`));
        const id = /r:id="([^"]+)"/.exec(tag)[1];
        const target = /Target="([^"]+)"/.exec(read("xl/_rels/workbook.xml.rels").match(/<Relationship\b[^>]*>/g).find((t) => t.includes(`Id="${id}"`)))[1];
        path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
    } else {
        name = "assignments";
        path = "xl/worksheets/satisfaculty-assignments.xml";
        const sheetId = 1 + Math.max(...[...read("xl/workbook.xml").matchAll(/sheetId="(\d+)"/g)].map((m) => Number(m[1])));
        const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        // The highlight for changed rows: a fill added to the workbook's list of conditional formats, and a
        // rule in the new tab that uses it wherever column G (Changed) is not blank.
        let rule = "";
        const formats = /<dxfs count="(\d+)"\s*(\/?)>/.exec(read("xl/styles.xml"));
        if (formats) {
            const fill = '<dxf><fill><patternFill><bgColor rgb="FFFFEB9C"/></patternFill></fill></dxf>';
            write("xl/styles.xml", read("xl/styles.xml")
                .replace(formats[0], `<dxfs count="${Number(formats[1]) + 1}">` + (formats[2] ? "</dxfs>" : ""))
                .replace("</dxfs>", fill + "</dxfs>"));
            rule = `<conditionalFormatting sqref="A2:G1048576"><cfRule type="expression" dxfId="${formats[1]}" priority="1">` +
                `<formula>$G2&lt;&gt;""</formula></cfRule></conditionalFormatting>`;
        }
        // Wide enough to read the Course, Faculty and Changed columns (A, B and G).
        const widths = '<cols><col min="1" max="1" width="55" customWidth="1"/><col min="2" max="2" width="28" customWidth="1"/>' +
            '<col min="7" max="7" width="28" customWidth="1"/></cols>';
        write(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${main}">${widths}<sheetData/>${rule}</worksheet>`);
        write("xl/workbook.xml", read("xl/workbook.xml").replace("</sheets>", `<sheet name="${name}" sheetId="${sheetId}" r:id="rIdSatisfaculty"/></sheets>`));
        write("xl/_rels/workbook.xml.rels", read("xl/_rels/workbook.xml.rels").replace("</Relationships>",
            `<Relationship Id="rIdSatisfaculty" Type="${office}/worksheet" Target="/${path}"/></Relationships>`));
        write("[Content_Types].xml", read("[Content_Types].xml").replace("</Types>",
            `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`));
    }
    let xml = read(path);
    const sheetData = /<sheetData\s*\/>|<sheetData\b[^>]*>.*?<\/sheetData>/s.exec(xml)[0];
    for (const [mark, what] of [["<mergeCell", "merged cells"], ["<tablePart", "an Excel table"], ["<legacyDrawing", "comments"]]) {
        if (xml.includes(mark)) throw new Error(`the ${name} tab has ${what}, which cannot be kept in place when rows move`);
    }
    if (/<f[\s>\/]/.test(sheetData)) throw new Error(`the ${name} tab has formulas, which cannot be kept in place when rows move`);

    // The tab's values as they are now, read with SheetJS. The first row holds the column names.
    const sheet = book.Sheets[name] ?? {};
    const empty = !Object.keys(sheet).some((key) => key[0] !== "!");
    const range = empty ? { s: { r: 0, c: 0 }, e: { r: 0, c: -1 } } : decode_range(sheet["!ref"]);
    const valueAt = (row, c) => sheet[encode_col(c) + row]?.v;
    const headerRow = range.s.r + 1;
    const column = {};  // column name -> column index, adding the columns that are missing after the last one
    for (let c = range.s.c; c <= range.e.c; c++) column[String(valueAt(headerRow, c) ?? "").trim().toLowerCase()] ??= c;
    const edits = new Map();  // row number -> [[column index, value]]
    const edit = (row, c, value) => edits.set(row, [...(edits.get(row) ?? []), [c, value]]);
    for (const title of COLUMNS) {
        if (!(title.toLowerCase() in column)) {
            column[title.toLowerCase()] = ++range.e.c;
            edit(headerRow, range.e.c, title);
        }
    }
    const existing = [];
    for (let row = headerRow + 1; row <= range.e.r + 1; row++) {
        const value = (title) => valueAt(row, column[title]);
        existing.push({ row, course: String(value("course") ?? "").trim(), faculty: String(value("faculty") ?? "").trim(), sections: value("sections") ?? "" });
    }

    // What each row of the result holds, by column, and which of those cells differ from what is there.
    const plan = planRows(existing, rows, facultyNames);
    const values = ({ to, changed }) => ({
        course: to.course, faculty: to.faculty, sections: to.sections, tc: Number(to.tc.toFixed(2)),
        rank: to.rank, lock: to.lock, changed,
    });
    for (const update of plan.updates) {
        for (const [title, value] of Object.entries(values(update))) {
            const now = valueAt(update.row, column[title]);
            if (title === "lock" ? blank(now) !== blank(value) : !same(now, value)) edit(update.row, column[title], value);
        }
    }
    const deleted = new Set(plan.deletes.map((d) => d.row));

    // Rewrite the rows. A row that is neither edited nor moved keeps its original text.
    const original = new Map();  // row number -> its XML
    for (const [text, attributes] of sheetData.matchAll(/<row\b([^>]*?)(?:\/>|>.*?<\/row>)/gs)) {
        const r = /\br="(\d+)"/.exec(attributes);
        if (!r) throw new Error(`the ${name} tab has rows without row numbers`);
        original.set(Number(r[1]), text);
    }
    const out = [];
    let lastRow = 0;
    const emit = (from, row, changes) => {  // from: the original row number, or null for a new row
        lastRow = row;
        const text = original.get(from) ?? "<row/>";
        if (changes.length === 0 && row === from) return out.push(text);
        const attributes = /<row\b([^>]*?)\/?>/.exec(text)[1].replace(/\s*\b(r|spans)="[^"]*"/g, "");
        const cells = new Map();  // column index -> the cell's XML
        const styles = new Map();  // column index -> the cell's style number
        for (const [cell, cellAttributes] of text.matchAll(/<c\b([^>]*?)(?:\/>|>.*?<\/c>)/gs)) {
            const col = /\br="([A-Z]+)\d+"/.exec(cellAttributes);
            if (!col) throw new Error(`the ${name} tab has cells without cell names`);
            cells.set(decode_col(col[1]), cell.replace(/(\br="[A-Z]+)\d+"/, `$1${row}"`));
            styles.set(decode_col(col[1]), /\bs="(\d+)"/.exec(cellAttributes)?.[1]);
        }
        for (const [c, value] of changes) cells.set(c, cellXml(encode_col(c) + row, styles.get(c), value));
        const inner = [...cells.keys()].sort((a, b) => a - b).map((c) => cells.get(c)).join("");
        out.push(`<row r="${row}"${attributes}>${inner}</row>`);
    };
    const newRow = (insert) => Object.entries(values(insert)).map(([title, value]) => [column[title], value]);
    let shift = 0;  // how far rows have moved down so far
    for (const from of [...new Set([...original.keys(), headerRow])].sort((a, b) => a - b)) {
        if (deleted.has(from)) { shift--; continue; }
        emit(from, from + shift, edits.get(from) ?? []);
        for (const insert of plan.inserts.filter((i) => i.after === from)) emit(null, from + ++shift, newRow(insert));
    }
    for (const insert of plan.inserts.filter((i) => i.after === null)) emit(null, lastRow + 1, newRow(insert));

    xml = xml.replace(sheetData, () => `<sheetData>${out.join("")}</sheetData>`);
    range.e.r = Math.max(lastRow, headerRow) - 1;
    xml = xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="${encode_range(range)}"/>`);
    write(path, xml);

    // Formulas in the other tabs are kept as they are, together with the results stored with them.
    const warnings = [];
    const withFormulas = book.SheetNames.filter((tab) => tab !== name && Object.values(book.Sheets[tab]).some((cell) => cell?.f !== undefined));
    if (withFormulas.length > 0) {
        warnings.push(`Formulas in other tabs (${withFormulas.join(", ")}) may show old results until the spreadsheet recalculates ` +
            `(in Excel: Ctrl+Alt+F9). Check any that point at a single cell of the ${name} tab: its rows may have moved.`);
    }
    return {
        bytes: new Uint8Array(XLSX.CFB.write(zip, { fileType: "zip", type: "array", compression: true })),
        removed: plan.deletes.map(({ course, faculty }) => ({ course, faculty })),
        warnings,
    };
}
