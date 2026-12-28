// Labels, and the expressions that pick things by them.
//
// Courses, rooms, time slots and instructors each have a name and any number of labels.
// An expression picks some of them:
//
//     Lecture && !AERO N100           what is called or labeled Lecture, except AERO N100
//     ASEN-2501-* || APPM-2350-010    a * stands for any characters
//     (Lab || Studio) && Large        parentheses group
//
// The operators are && (and), || (or), ! (not) and parentheses. Anything else is a word: a name or a label,
// spaces included. Capitalization and extra spaces do not matter. Names and labels cannot contain the
// operators or parentheses.

const normalize = (text) => String(text).trim().toLowerCase().replace(/\s+/g, " ");

// The labels in a cell, which are separated by ";".
export const labelList = (cell) => String(cell ?? "").split(";").map((label) => label.trim()).filter((label) => label);

// A word of an expression: { text, fits(name) }, where fits says whether the word is that name or label.
function word(text) {
    const wanted = normalize(text);
    if (!wanted.includes("*")) return { text, fits: (name) => normalize(name) === wanted };
    const pattern = new RegExp("^" + wanted.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    return { text, fits: (name) => pattern.test(normalize(name)) };
}

// Parse an expression into a tree of { word }, { not }, { and: [a, b] } and { or: [a, b] }.
// A blank expression gives null. Throws if the expression cannot be read.
export function parseExpression(text) {
    const tokens = String(text ?? "").split(/(&&|\|\||!|\(|\))/).map((token) => token.trim()).filter((token) => token);
    if (tokens.length === 0) return null;
    const fail = (why) => { throw new Error(`cannot read "${text}": ${why}`); };
    let i = 0;
    // In order of how tightly they bind: !, then &&, then ||.
    function term() {
        const token = tokens[i++];
        if (token === undefined) fail("something is missing at the end");
        if (token === "!") return { not: term() };
        if (token === "(") {
            const inside = either();
            if (tokens[i++] !== ")") fail('a "(" is not closed');
            return inside;
        }
        if (["&&", "||", ")"].includes(token)) fail(`"${token}" is out of place`);
        return { word: word(token) };
    }
    function both() {
        let left = term();
        while (tokens[i] === "&&") { i++; left = { and: [left, term()] }; }
        return left;
    }
    function either() {
        let left = both();
        while (tokens[i] === "||") { i++; left = { or: [left, both()] }; }
        return left;
    }
    const tree = either();
    if (i < tokens.length) fail(`"${tokens[i]}" is out of place`);
    return tree;
}

// Does the expression pick this thing? has(word) says whether one word applies to it.
export function picks(tree, has) {
    if (tree === null) return true;
    if (tree.word) return has(tree.word);
    if (tree.not) return !picks(tree.not, has);
    if (tree.and) return picks(tree.and[0], has) && picks(tree.and[1], has);
    return picks(tree.or[0], has) || picks(tree.or[1], has);
}

// The words of an expression, to check that each one means something.
export function wordsOf(tree) {
    if (tree === null) return [];
    if (tree.word) return [tree.word];
    return [tree.not ?? [], tree.and ?? [], tree.or ?? []].flat().flatMap(wordsOf);
}

// The usual meaning of a word: the thing's name, or one of its labels.
export const called = (thing) => (word) => word.fits(thing.name) || thing.labels.some(word.fits);
