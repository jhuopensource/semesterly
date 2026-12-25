/**
 * Checks a course's JHU "Prerequisites" text against the courses on a transcript.
 *
 * Only the prerequisites field is read, never the course description. The text is
 * free-form, so this is a best-effort parser: the UI always shows the original text
 * next to anything it reports as unmet.
 */

export interface TranscriptCourse {
  code: string;
  grade: string | null; // null for transfer and exam credit
  term: string | null; // e.g. "Fall 2026"
}

export type Requirement =
  | { type: "course"; code: string; minGrade?: string }
  | { type: "and" | "or"; items: Requirement[] };

const GRADES = ["D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
const NOT_EARNED = ["F", "U", "W"];
const AWAITING = ["X", "I", "NR"];
const SEASONS: Record<string, number> = {
  Intersession: 0,
  Spring: 1,
  Summer: 2,
  Fall: 3,
};

// Course numbers, with or without the school prefix: EN.601.226, 110.202, 601.340/440
const CODE = "(?:[A-Z]{2}\\.)?\\d{3}\\.\\d{3}(?:\\[[A-D][+-]?\\])?(?:/\\d{3})*";
// A list of courses such as "A, B, or C". Two codes with no joiner end the list.
const CODE_LIST = `${CODE}(?:\\s*(?:,\\s*(?:or|and)?|/|\\bor\\b|\\band\\b)\\s*${CODE})*`;

// Start of a sentence part that limits who may enroll, rather than requiring a course
const RESTRICTION = new RegExp(
  "statistics sequence restriction|students?\\s+(?:may|can|who)\\b|" +
    `credit (?:cannot|will not)|no student may|(?:${CODE}\\s+)?may not be taken`,
  "i"
);
// Restrictions worded so that everything after them belongs to the restriction
const WHOLE_SENTENCE =
  /not eligible|not open|who (?:have |has )?(?:already )?(?:taken|took|completed)[^]*may not/i;

const stripRestriction = (sentence: string): string => {
  const marker = RESTRICTION.exec(sentence);
  if (!marker) return sentence;

  const before = sentence.slice(0, marker.index);
  const rest = sentence.slice(marker.index);
  if (WHOLE_SENTENCE.test(rest)) return before;

  const list = new RegExp(`${CODE_LIST}(?:,?\\s*(?:but )?not (?:both|all))?`, "i").exec(
    rest
  );
  if (!list) return sentence;
  return `${before} ${stripRestriction(rest.slice(list.index + list[0].length))}`;
};

const CONCURRENT =
  /,?\s*(?:prereq(?:uisite)?\s+)?(?:(?:may|can) be taken|(?:may|can) take)?\s*(?:(?:prior to|prior|before)\s+(?:or|and)\s+)?(?:concurrently|while (?:taking|enrolled in)|concurrent(?:ly)? (?:enrollment )?with)(?:\s+(?:with\s+)?[A-Z]{2}\.\d{3}\.\d{3})?/i;

type Token = { type: "course"; node: Requirement } | { type: "and" | "or" | "(" | ")" };

const tokenize = (sentence: string): Token[] => {
  const pattern = new RegExp(
    "(?<grade>\\b(?:grade of )?[A-D][+-]?(?= (?:or (?:better|higher)|is required)))|" +
      `(?<code>${CODE})|(?<apcalc>AP (?:Calc(?:ulus)? )?BC)|` +
      "(?<apcs>AP Computer Science)|(?<op>\\band\\b|\\bor\\b(?! (?:better|higher))|[()])",
    "gi"
  );
  const tokens: Token[] = [];
  let minGrade: string | undefined;

  const addCourse = (code: string, grade: string | undefined) =>
    tokens.push({
      type: "course",
      node: { type: "course", code, ...(grade && { minGrade: grade }) },
    });

  Array.from(sentence.matchAll(pattern)).forEach((match) => {
    const { grade, code, apcalc, apcs, op } = match.groups;
    if (grade) {
      minGrade = grade.replace(/grade of /i, "").toUpperCase();
    } else if (code) {
      const own = /\[([A-D][+-]?)\]/i.exec(code);
      addCourse(code.replace(/\[.*?\]|\/.*$/g, "").toUpperCase(), own?.[1] ?? minGrade);
    } else if (apcalc) {
      addCourse("AS.110.108", undefined);
    } else if (apcs) {
      addCourse("EN.500.112", undefined);
    } else {
      tokens.push({ type: op.toLowerCase() as "and" });
    }
  });
  return tokens;
};

const combine = (type: "and" | "or", items: Requirement[]): Requirement | null => {
  if (items.length === 0) return null;
  return items.length === 1 ? items[0] : { type, items };
};

/**
 * Builds the requirement groups of one sentence. In this catalog "A or B and C or D"
 * means (A or B) and (C or D), so "or" binds tighter than "and". Two courses or
 * groups with nothing between them are separate requirements.
 */
const parseTokens = (tokens: Token[]): Requirement[] => {
  let position = 0;

  const parseGroups = (): Requirement[] => {
    const groups: Requirement[] = [];
    let options: Requirement[] = [];
    let joinWithOr = false;

    const closeGroup = () => {
      const group = combine("or", options);
      if (group) groups.push(group);
      options = [];
    };

    while (position < tokens.length) {
      const token = tokens[position++];
      if (token.type === ")") break;
      if (token.type === "or") {
        joinWithOr = true;
      } else if (token.type === "and") {
        closeGroup();
        joinWithOr = false;
      } else {
        const node =
          token.type === "course" ? token.node : combine("and", parseGroups());
        if (node) {
          if (!joinWithOr) closeGroup();
          options.push(node);
          joinWithOr = false;
        }
      }
    }
    closeGroup();
    return groups;
  };

  const groups: Requirement[] = [];
  while (position < tokens.length) groups.push(...parseGroups());
  return groups;
};

/** Returns null when the text names no course that can be checked. */
export const parsePrerequisites = (text: string): Requirement | null => {
  const plain = (text || "")
    .replace(/<a\b[^]*?<\/a>/gi, ". ")
    .replace(/<[^>]*>/g, " ")
    .replace(/(\d{3}\.\d{3})(?=[a-z])/gi, "$1 "); // e.g. "EN.553.291OR"

  // A period ends a sentence unless it is the dot inside a course number
  const sentences = plain.split(/(?:\.(?=\s|$)|;|\n)+/);

  const groups: Requirement[] = [];
  sentences.forEach((sentence) => {
    // drop "may be taken concurrently" so its "or" and course number are not read
    const requirement = stripRestriction(sentence).replace(CONCURRENT, " ");
    groups.push(...parseTokens(tokenize(requirement)));
  });

  return combine("and", groups);
};

const termIndex = (term: string): number => {
  const [season, year] = term.split(" ");
  return Number(year) * 10 + SEASONS[season];
};

/**
 * How a transcript entry counts toward a course taken in the term `semester`. Only
 * earlier terms can complete it, and those still awaiting a grade are assumed passed.
 */
const standing = (
  taken: TranscriptCourse,
  semester: string,
  minGrade?: string
): "completed" | "awaiting" | "planned" | null => {
  const grade = taken.grade?.toUpperCase() ?? null;
  if (NOT_EARNED.includes(grade)) return null;
  if (taken.term) {
    const difference = termIndex(taken.term) - termIndex(semester);
    if (difference > 0) return null;
    // taken in the term being scheduled, so alongside the course, not before it
    if (difference === 0) return "planned";
  }
  if (AWAITING.includes(grade)) return "awaiting";
  // Pass/satisfactory grades have no letter to compare
  const tooLow =
    minGrade &&
    GRADES.includes(grade) &&
    GRADES.indexOf(grade) < GRADES.indexOf(minGrade);
  return tooLow ? null : "completed";
};

const matches = (required: string, code: string): boolean =>
  required.length === 7 ? code.endsWith(required) : code === required;

interface CheckContext {
  transcript: TranscriptCourse[];
  semester: string; // the term being scheduled, e.g. "Spring 2027"
  scheduled: string[]; // codes of the other courses on the calendar
}

export interface PrerequisiteStatus {
  status: "ok" | "awaiting" | "concurrent" | "missing";
  missing: string; // unmet requirements, e.g. "A AND (B OR C)"
  concurrent: string[]; // courses planned for the same term that fill a requirement
  registered: string[]; // the concurrent courses found on the transcript
  awaiting: string[]; // courses assumed passed until their grade is back
}

type CourseRequirement = Extract<Requirement, { type: "course" }>;

const isMet = (
  node: Requirement,
  hasCourse: (course: CourseRequirement) => boolean
): boolean => {
  if (node.type === "course") return hasCourse(node);
  return node.type === "and"
    ? node.items.every((item) => isMet(item, hasCourse))
    : node.items.some((item) => isMet(item, hasCourse));
};

const coursesIn = (node: Requirement): CourseRequirement[] =>
  node.type === "course"
    ? [node]
    : node.items.reduce((all, item) => all.concat(coursesIn(item)), []);

const describe = (node: Requirement, nested = false): string => {
  if (node.type === "course") {
    return node.minGrade ? `${node.code} (${node.minGrade} or better)` : node.code;
  }
  const joined = node.items
    .map((item) => describe(item, true))
    .join(` ${node.type.toUpperCase()} `);
  return nested ? `(${joined})` : joined;
};

/**
 * Compares a course's prerequisites with the transcript and the calendar. A
 * requirement is "concurrent" when it needs a course on the calendar or on the
 * transcript for the same term, whether or not the catalog text says that is allowed.
 */
export const checkPrerequisites = (
  prerequisites: string,
  { transcript, semester, scheduled }: CheckContext
): PrerequisiteStatus => {
  const find = (
    course: CourseRequirement,
    wanted: "completed" | "awaiting" | "planned"
  ) =>
    transcript.filter(
      (taken) =>
        matches(course.code, taken.code) &&
        standing(taken, semester, course.minGrade) === wanted
    );
  const graded = (course: CourseRequirement) => find(course, "completed").length > 0;
  // a course still awaiting its grade is expected to count
  const completed = (course: CourseRequirement) =>
    graded(course) || find(course, "awaiting").length > 0;
  const sameTerm = (course: CourseRequirement): string[] => [
    ...scheduled.filter((code) => matches(course.code, code)),
    ...find(course, "planned").map((entry) => entry.code),
  ];

  const requirement = parsePrerequisites(prerequisites);
  let groups: Requirement[] = [];
  if (requirement) {
    groups = requirement.type === "and" ? requirement.items : [requirement];
  }

  const missing: Requirement[] = [];
  const concurrent = new Set<string>();
  const registered = new Set<string>();
  const awaiting = new Set<string>();
  // note which ungraded courses a requirement not met by grades alone rests on
  groups
    .filter((group) => !isMet(group, graded))
    .forEach((group) =>
      coursesIn(group).forEach((course) =>
        find(course, "awaiting").forEach((entry) => awaiting.add(entry.code))
      )
    );
  groups
    .filter((group) => !isMet(group, completed))
    .forEach((group) => {
      const planned = (course: CourseRequirement) =>
        completed(course) || sameTerm(course).length > 0;
      if (!isMet(group, planned)) {
        missing.push(group);
        return;
      }
      coursesIn(group)
        .filter((course) => !completed(course))
        .forEach((course) => {
          sameTerm(course).forEach((code) => concurrent.add(code));
          find(course, "planned").forEach((entry) => registered.add(entry.code));
        });
    });

  let status: PrerequisiteStatus["status"] = "ok";
  if (missing.length) status = "missing";
  else if (concurrent.size) status = "concurrent";
  else if (awaiting.size) status = "awaiting";

  const unmet: Requirement =
    missing.length === 1 ? missing[0] : { type: "and", items: missing };
  return {
    status,
    missing: missing.length ? describe(unmet) : "",
    concurrent: Array.from(concurrent),
    registered: Array.from(registered),
    awaiting: Array.from(awaiting),
  };
};
