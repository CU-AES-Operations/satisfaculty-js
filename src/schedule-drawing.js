// Draw a schedule as a room-by-time grid for each day. The picture is SVG, returned as text.
//
// rows:  [{ Course, Room, Days, Start, End, Instructors (or Instructor), Enrollment, Changed }]
//        the schedule, as in the schedule tab or schedule.csv (see scheduling-solve.js). Start and End are
//        times such as "8:30". A class with something in Changed gets a red outline.
// rooms: [{ name, capacity, shared }] from the top row down. Rooms marked shared take little space: on each
//        day they share rows where their classes do not overlap, and are left out when they have no class.
//        A room that is in the schedule but not in this list is drawn below the others, as a shared room.
// Returns { svg, width, height }.

const YEAR_COLORS = { 1000: "#FFFFFF", 2000: "#9BC2E6", 3000: "#A9D08E", 4000: "#D9B3FF", 5000: "#FFD85D", 6000: "#F1995D" };
const DAY_ORDER = ["M", "T", "W", "TH", "F"];
const DAY_NAMES = { M: "MONDAY", T: "TUESDAY", W: "WEDNESDAY", TH: "THURSDAY", F: "FRIDAY" };

const timeToMinutes = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
const minutesToTime = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
const expandDays = (s) => String(s).toUpperCase().match(/TH|[MTWF]/g) ?? [];

// A color for the course's level: ASEN-2012-001 is a 2000-level course.
function courseColor(name) {
    const parts = String(name).split("-");
    if (parts.length >= 2 && /^\d+$/.test(parts[1])) return YEAR_COLORS[Math.floor(parseInt(parts[1], 10) / 1000) * 1000] ?? "#BBBBBB";
    return "#BBBBBB";
}

function intervalsOverlap(a, b) {
    for (const [sa, ea] of a) for (const [sb, eb] of b) if (sa < eb && sb < ea) return true;
    return false;
}

// Which row of the grid each room gets on one day. Rooms are taken from the bottom row up; a shared room
// goes into the first row of shared rooms where its classes fit, or into a new row.
function computeRows(dayClasses, roomsBottomUp, shared) {
    const roomIntervals = {};
    for (const c of dayClasses) (roomIntervals[c.Room] ??= []).push([c.StartMin, c.EndMin]);
    const rows = [];  // { rooms: Set, intervals: [] }
    const roomToRow = {};
    for (const room of roomsBottomUp) {
        const intervals = roomIntervals[room] ?? [];
        if (shared.has(room) && intervals.length === 0) continue;
        let row = shared.has(room)
            ? rows.findIndex((r) => [...r.rooms].every((x) => shared.has(x)) && !intervalsOverlap(intervals, r.intervals))
            : -1;
        if (row < 0) row = rows.push({ rooms: new Set(), intervals: [] }) - 1;
        rows[row].rooms.add(room);
        rows[row].intervals.push(...intervals);
        roomToRow[room] = row;
    }
    return { rows: rows.map((r) => r.rooms), roomToRow };
}

export function drawSchedule(rows, rooms) {
    // One record per class meeting: a course on one day.
    const meetings = [];
    for (const r of rows) {
        for (const day of expandDays(r.Days)) {
            meetings.push({
                Course: r.Course, Room: r.Room, Day: day, StartMin: timeToMinutes(r.Start), EndMin: timeToMinutes(r.End),
                Instructor: r.Instructors ?? r.Instructor ?? "", Enrollment: r.Enrollment === "" ? "?" : parseInt(r.Enrollment, 10),
                Changed: Boolean(r.Changed),
            });
        }
    }
    const listed = new Set(rooms.map((room) => room.name));
    const unlisted = [...new Set(meetings.map((m) => m.Room))].filter((name) => !listed.has(name)).sort();
    const capacity = Object.fromEntries(rooms.map((room) => [room.name, room.capacity]));
    const shared = new Set([...rooms.filter((room) => room.shared).map((room) => room.name), ...unlisted]);
    const roomsBottomUp = [...rooms.map((room) => room.name), ...unlisted].reverse();

    const days = DAY_ORDER.filter((d) => meetings.some((m) => m.Day === d));
    const minT = Math.floor(Math.min(...meetings.map((m) => m.StartMin)) / 60) * 60;
    const maxT = (Math.floor(Math.max(...meetings.map((m) => m.EndMin)) / 60) + 1) * 60;

    // Layout in SVG user units (px). Each day's panel is as tall as its rows need.
    const W = 1500, rowPx = 24, gap = 16;
    const marginL = 130, marginR = 20, marginT = 28, marginB = 40;
    const perDay = days.map((day) => {
        const dayClasses = meetings.filter((m) => m.Day === day);
        const { rows: dayRows, roomToRow } = computeRows(dayClasses, roomsBottomUp, shared);
        return { day, dayClasses, dayRows, roomToRow, n: Math.max(dayRows.length, 1) };
    });
    const H = perDay.reduce((h, d) => h + marginT + d.n * rowPx + marginB + gap, 0) - gap + 10;

    const plotW = W - marginL - marginR;
    const xOf = (t) => marginL + (t - minT) / (maxT - minT) * plotW;
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const f = (v) => Math.round(v * 100) / 100;
    const text = (x, y, str, cls, extra = "") => `<text x="${f(x)}" y="${f(y)}" class="${cls}"${extra}>${esc(str)}</text>`;

    const parts = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif">`);
    parts.push(`<style>
text { fill: #000; dominant-baseline: central; }
.title { font-size: 15px; font-weight: bold; text-anchor: middle; }
.course { font-size: 8px; font-weight: bold; text-anchor: middle; }
.sub { font-size: 7px; text-anchor: middle; }
.ylab { font-size: 11px; text-anchor: end; }
.xlab, .axis { font-size: 11px; text-anchor: middle; }
.rowline { stroke: gray; stroke-width: 0.5; }
.hourline { stroke: gray; stroke-width: 0.5; stroke-opacity: 0.3; }
.frame { fill: none; stroke: #000; stroke-width: 1; }
.box { stroke: #000; stroke-width: 1; }
.box.changed { stroke: #d00000; stroke-width: 2.5; }
</style>`);
    parts.push(`<rect width="${W}" height="${H}" fill="#fff"/>`);

    let cursorY = 0;
    perDay.forEach(({ day, dayClasses, dayRows, roomToRow, n }) => {
        const top = cursorY + marginT;
        const plotH = n * rowPx;
        cursorY += marginT + plotH + marginB + gap;
        const yOf = (i) => top + plotH - (i + 0.5) * rowPx;  // row i (0 = bottom) -> the y of its middle
        const sharing = new Set();
        for (const s of dayRows) if (s.size > 1) for (const r of s) sharing.add(r);

        parts.push(`<g id="day-${day}">`);
        parts.push(text(marginL + plotW / 2, top - 16, DAY_NAMES[day] ?? day, "title"));
        for (let i = 0; i <= n; i++) {
            const y = f(top + plotH - i * rowPx);
            parts.push(`<line class="rowline" x1="${marginL}" x2="${marginL + plotW}" y1="${y}" y2="${y}"/>`);
        }
        for (const c of dayClasses) {
            const x = xOf(c.StartMin), w = xOf(c.EndMin) - x;
            const y = yOf(roomToRow[c.Room]), h = rowPx * 0.8;
            const sub = sharing.has(c.Room) ? `${c.Room} (${c.Instructor}, ${c.Enrollment})` : `(${c.Instructor}, ${c.Enrollment})`;
            parts.push(`<g><title>${esc(`${c.Course}\n${c.Room}, ${c.Instructor}, ${c.Enrollment}\n${day} ${minutesToTime(c.StartMin)}-${minutesToTime(c.EndMin)}`)}</title>`);
            parts.push(`<rect class="box${c.Changed ? " changed" : ""}" x="${f(x)}" y="${f(y - h / 2)}" width="${f(w)}" height="${f(h)}" fill="${courseColor(c.Course)}"/>`);
            parts.push(text(x + w / 2, y - rowPx * 0.2, c.Course, "course"));
            parts.push(text(x + w / 2, y + rowPx * 0.2, sub, "sub"));
            parts.push("</g>");
        }
        for (let t = minT; t <= maxT; t += 60) {
            const x = f(xOf(t));
            parts.push(`<line class="hourline" x1="${x}" x2="${x}" y1="${f(top)}" y2="${f(top + plotH)}"/>`);
        }
        parts.push(`<rect class="frame" x="${marginL}" y="${f(top)}" width="${plotW}" height="${f(plotH)}"/>`);
        dayRows.forEach((s, i) => {
            const label = s.size === 1 ? `${[...s][0]} (${capacity[[...s][0]] ?? "?"})` : `Shared: ${s.size} rooms`;
            parts.push(text(marginL - 8, yOf(i), label, "ylab"));
        });
        parts.push(text(0, 0, "Room (Capacity)", "axis", ` transform="translate(14 ${f(top + plotH / 2)}) rotate(-90)"`));
        for (let t = minT; t <= maxT; t += 60) parts.push(text(xOf(t), top + plotH + 12, minutesToTime(t), "xlab"));
        parts.push(text(marginL + plotW / 2, top + plotH + 30, "Time", "axis"));
        parts.push("</g>");
    });
    parts.push("</svg>");
    return { svg: parts.join("\n"), width: W, height: H };
}

// A PNG picture of a drawing, as a Blob (browser only). scale 2 keeps the small text crisp.
export async function drawingToPng({ svg, width, height }, scale = 2) {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
        const image = new Image();
        await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
        const canvas = Object.assign(document.createElement("canvas"), { width: width * scale, height: height * scale });
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        return await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    } finally {
        URL.revokeObjectURL(url);
    }
}

// A PDF of a drawing, as a Blob (browser only): one page of exactly the figure's size, drawn from the same
// SVG by pdfmake, so the text stays text and the lines stay sharp. pdfmake and its font come from the
// jsDelivr CDN at the version given (the one in package.json), and only when a PDF is asked for.
export async function drawingToPdf({ svg, width, height }, pdfmakeVersion) {
    const cdn = `https://cdn.jsdelivr.net/npm/pdfmake@${pdfmakeVersion}/build/`;
    await import(cdn + "pdfmake.min.js");   // defines the global pdfMake
    await import(cdn + "vfs_fonts.js");     // gives it the Roboto font
    const pt = 0.75;  // points per SVG pixel
    return pdfMake.createPdf({
        pageSize: { width: width * pt, height: height * pt },
        pageMargins: 0,
        content: [{ svg, width: width * pt }],
    }).getBlob();
}
