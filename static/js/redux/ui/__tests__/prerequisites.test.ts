import { checkPrerequisites, TranscriptCourse } from "../prerequisites";

const taken = (
  code: string,
  grade: string | null = "A",
  term = "Fall 2025"
): TranscriptCourse => ({ code, grade, term });

const check = (
  text: string,
  transcript: TranscriptCourse[] = [],
  scheduled: string[] = []
) => checkPrerequisites(text, { transcript, scheduled, semester: "Spring 2027" });

const unmet = (text: string, transcript: TranscriptCourse[] = []) =>
  check(text, transcript).missing;

describe("checkPrerequisites", () => {
  it("has nothing to report without course numbers", () => {
    expect(unmet("")).toEqual("");
    expect(unmet("Permission of instructor.")).toEqual("");
  });

  it("lists each unmet requirement", () => {
    const text = "EN.601.220 AND EN.601.226 AND (AS.110.201 OR EN.553.291)";
    expect(unmet(text, [taken("EN.601.220")])).toEqual(
      "EN.601.226 AND (AS.110.201 OR EN.553.291)"
    );
    expect(unmet(text, [taken("EN.601.220"), taken("EN.601.226")])).toEqual(
      "AS.110.201 OR EN.553.291"
    );
  });

  it("handles nested parentheses", () => {
    const text = "(EN.553.291 OR ((AS.110.201 OR AS.110.212) AND AS.110.302))";
    expect(unmet(text, [taken("AS.110.201")])).not.toEqual("");
    expect(unmet(text, [taken("AS.110.201"), taken("AS.110.302")])).toEqual("");
  });

  it("ignores credit restrictions", () => {
    const text =
      "Students may receive credit for only one of the following: EN.601.315, EN.601.415, OR EN.601.615. EN.601.226";
    expect(unmet(text)).toEqual("EN.601.226");
    expect(unmet("Students can only receive credit for one of 601.340/440.")).toEqual(
      ""
    );
  });

  it("ignores a restriction that runs into the requirement", () => {
    expect(
      unmet(
        "Students may only receive credit for one of the following: EN.553.420 OR EN.553.421 AS.110.109 OR AS.110.113"
      )
    ).toEqual("AS.110.109 OR AS.110.113");
    expect(
      unmet(
        "Student may not enroll if taken EN.601.231 OR EN.601.431 EN.500.112 OR EN.601.220"
      )
    ).toEqual("EN.500.112 OR EN.601.220");
  });

  it("ignores enrollment restrictions", () => {
    expect(
      unmet(
        "Students who have taken, or are currently enrolled in AS.110.201, are not eligible to take EN.553.291. AS.110.109"
      )
    ).toEqual("AS.110.109");
    expect(
      unmet(
        "AS.110.109 Statistics Sequence restriction - Students who have completed any of these courses may not register: EN.553.420 EN.553.421",
        [taken("AS.110.109")]
      )
    ).toEqual("");
    expect(
      unmet("Students who took EN.553.385 prior to Fall 2023 may not take EN.553.480.")
    ).toEqual("");
  });

  it("reports courses taken concurrently from the calendar", () => {
    const text = "EN.601.220 AND (EN.601.226 OR EN.601.229)";
    expect(check(text, [taken("EN.601.220")], ["EN.601.226"])).toEqual({
      status: "concurrent",
      missing: "",
      concurrent: ["EN.601.226"],
      registered: [],
      awaiting: [],
    });
    expect(check(text, [], ["EN.601.226"])).toEqual({
      status: "missing",
      missing: "EN.601.220",
      concurrent: ["EN.601.226"],
      registered: [],
      awaiting: [],
    });
  });

  it("is ok when an option was completed, even if another is on the calendar", () => {
    const text = "AS.110.201 OR EN.553.291";
    expect(check(text, [taken("AS.110.201")], ["EN.553.291"]).status).toEqual("ok");
  });

  it("does not require the course named after 'while taking'", () => {
    const text =
      "AS.110.202 or AS.110.211, prereq can be taken while taking EN.520.214";
    expect(unmet(text, [taken("AS.110.211")])).toEqual("");
  });

  it("applies minimum grades", () => {
    const text = "A grade of C+ or better in EN.500.112 OR EN.601.220";
    expect(unmet(text, [taken("EN.601.220", "C")])).not.toEqual("");
    expect(unmet(text, [taken("EN.601.220", "B-")])).toEqual("");
    expect(unmet("AS.110.106[C]", [taken("AS.110.106", "D")])).not.toEqual("");
  });

  it("accepts transfer and exam credit", () => {
    expect(
      unmet("Grade of C- or better in AS.110.109, or a 5 on the AP BC exam.", [
        taken("AS.110.108", null),
      ])
    ).toEqual("");
  });

  it("assumes an earlier course still awaiting its grade was passed", () => {
    expect(check("EN.601.482", [taken("EN.601.482", "X", "Fall 2026")])).toMatchObject({
      status: "awaiting",
      awaiting: ["EN.601.482"],
    });
    expect(unmet("EN.601.482", [taken("EN.601.482", "F")])).toEqual("EN.601.482");
  });

  it("never counts a course from the scheduled term as completed", () => {
    ["X", "A", null].forEach((grade) => {
      const transcript = [taken("EN.601.482", grade, "Spring 2027")];
      expect(check("EN.601.482", transcript)).toEqual({
        status: "concurrent",
        missing: "",
        concurrent: ["EN.601.482"],
        registered: ["EN.601.482"],
        awaiting: [],
      });
    });
  });

  it("ignores a course from a later term", () => {
    const transcript = [taken("EN.601.482", "X", "Fall 2027")];
    expect(unmet("EN.601.482", transcript)).toEqual("EN.601.482");
  });

  it("reads course numbers written without a school prefix", () => {
    const text =
      "Grade of B+ or better in 110.201 or B- or better in 110.212 and B+ or better in 110.202";
    expect(unmet(text, [taken("AS.110.212", "B"), taken("AS.110.202", "A")])).toEqual(
      ""
    );
  });

  it("tolerates a missing space after a course number", () => {
    expect(unmet("EN.553.291OR EN.553.295", [taken("EN.553.295")])).toEqual("");
  });

  it("skips links and markup", () => {
    const text =
      'Complete lab safety training.\n<a href="https://example.com/1.2">\n  Click here\n</a> EN.520.349';
    expect(unmet(text)).toEqual("EN.520.349");
  });
});
