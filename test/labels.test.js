// Label expressions.   Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { labelList, parseExpression, picks, wordsOf, called } from "../src/labels.js";

const rooms = [
    { name: "AERO 120", labels: ["Lecture", "Large"] },
    { name: "AERO N100", labels: ["Lecture", "Lab"] },
    { name: "AERO 141", labels: ["Lab"] },
    { name: "MBE 157", labels: ["Main campus"] },
];
const picked = (expression) => rooms.filter((room) => picks(parseExpression(expression), called(room))).map((room) => room.name);

test("labels are separated by semicolons", () => {
    assert.deepEqual(labelList(" Lab; Lecture ;; "), ["Lab", "Lecture"]);
    assert.deepEqual(labelList(undefined), []);
});

test("a word is a name or a label, whatever its capitalization", () => {
    assert.deepEqual(picked("lecture"), ["AERO 120", "AERO N100"]);
    assert.deepEqual(picked("aero  141"), ["AERO 141"]);
    assert.deepEqual(picked("Main campus"), ["MBE 157"]);
    assert.deepEqual(picked("Seminar"), []);
});

test("and, or, not and parentheses", () => {
    assert.deepEqual(picked("Lecture && Lab"), ["AERO N100"]);
    assert.deepEqual(picked("Large || Lab"), ["AERO 120", "AERO N100", "AERO 141"]);
    assert.deepEqual(picked("Lecture && !AERO N100"), ["AERO 120"]);
    assert.deepEqual(picked("!(Lecture || Lab)"), ["MBE 157"]);
    assert.deepEqual(picked("!Lecture && !Lab"), ["MBE 157"]);
    // && binds tighter than ||
    assert.deepEqual(picked("Large || Lab && !Lecture"), ["AERO 120", "AERO 141"]);
    assert.deepEqual(picked("(Large || Lab) && !Lecture"), ["AERO 141"]);
});

test("a star stands for any characters", () => {
    assert.deepEqual(picked("AERO*"), ["AERO 120", "AERO N100", "AERO 141"]);
    assert.deepEqual(picked("AERO 1*"), ["AERO 120", "AERO 141"]);
    assert.deepEqual(picked("*1*"), ["AERO 120", "AERO N100", "AERO 141", "MBE 157"]);
    assert.deepEqual(picked("AERO.1*"), []);  // only the star is special
});

test("a blank expression picks everything", () => {
    assert.equal(parseExpression("  "), null);
    assert.deepEqual(picked(""), rooms.map((room) => room.name));
});

test("the words of an expression", () => {
    assert.deepEqual(wordsOf(parseExpression("(Large || AERO 141) && !Lab")).map((word) => word.text), ["Large", "AERO 141", "Lab"]);
});

test("an expression that cannot be read says why", () => {
    assert.throws(() => parseExpression("Lecture &&"), /something is missing at the end/);
    assert.throws(() => parseExpression("(Lecture || Lab"), /is not closed/);
    assert.throws(() => parseExpression("Lecture ) Lab"), /"\)" is out of place/);
    assert.throws(() => parseExpression("|| Lab"), /"\|\|" is out of place/);
});
