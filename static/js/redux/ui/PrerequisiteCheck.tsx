import React, { useEffect, useState } from "react";
import { ensureCsrfCookie, postTranscript } from "../actions";
import { getCourseInfoEndpoint } from "../constants/endpoints";
import { Course, DenormalizedCourse } from "../constants/commonTypes";
import { useAppDispatch, useAppSelector } from "../hooks";
import { getCurrentSemester } from "../state";
import {
  checkPrerequisites,
  PrerequisiteStatus,
  TranscriptCourse,
} from "./prerequisites";

interface CourseResult extends PrerequisiteStatus {
  code: string;
  prerequisites: string;
}

// listed in this order, so the courses that need attention come first
const STATUS_DISPLAY = {
  missing: { label: "Missing", color: "#d9534f" },
  concurrent: { label: "Planned concurrently", color: "#b8860b" },
  awaiting: { label: "OK - awaiting grades", color: "green" },
  ok: { label: "OK", color: "green" },
};

const STATUS_ORDER = Object.keys(STATUS_DISPLAY);

const cardStyle = (color: string): React.CSSProperties => ({
  marginTop: "8px",
  padding: "6px 8px",
  borderLeft: `3px solid ${color}`,
  borderRadius: "4px",
  background: "rgba(128, 128, 128, 0.12)",
  lineHeight: "1.5",
  fontSize: "small",
});

const ResultCard = ({ result, term }: { result: CourseResult; term: string }) => {
  const { label, color } = STATUS_DISPLAY[result.status];
  const fromTranscript = result.status === "concurrent" && result.registered.length > 0;

  return (
    <div style={cardStyle(color)}>
      <b>{result.code}</b>
      <div style={{ color, fontWeight: "bold" }}>
        {label}
        {fromTranscript && " (transcript)"}
      </div>
      {result.missing && <div>Needs: {result.missing}</div>}
      {result.awaiting.length > 0 && (
        <div>Assumed passed: {result.awaiting.join(", ")}</div>
      )}
      {result.concurrent.length > 0 && (
        <div>
          Also planned for {term}: {result.concurrent.join(", ")}
        </div>
      )}
      <details>
        <summary style={{ cursor: "pointer", textDecoration: "underline" }}>
          Full prerequisite text
        </summary>
        <div style={{ opacity: 0.75 }}>
          {result.prerequisites.replace(/<[^>]*>/g, " ")}
        </div>
      </details>
    </div>
  );
};

interface PrerequisiteCheckProps {
  courses: (Course | DenormalizedCourse)[];
}

/**
 * Checks every course on the calendar against a transcript PDF picked at the time of
 * the check. Only the results are kept; the courses read from the file are not.
 */
const PrerequisiteCheck = ({ courses }: PrerequisiteCheckProps) => {
  const dispatch = useAppDispatch();
  const semester = useAppSelector(getCurrentSemester);
  const [results, setResults] = useState<CourseResult[]>(null);
  const [message, setMessage] = useState("");

  const term = `${semester.name} ${semester.year}`;
  const courseIds = courses.map((course) => course.id).join();

  useEffect(() => {
    // Remove transcripts saved by an earlier version of this feature
    localStorage.removeItem("transcriptData");
    ensureCsrfCookie().catch(() => {});
  }, []);

  // Results describe one set of courses, so drop them when the calendar changes
  useEffect(() => {
    setResults(null);
    setMessage("");
  }, [courseIds, term]);

  const runCheck = async (completed: TranscriptCourse[]) => {
    setMessage("Checking...");
    try {
      const details: Course[] = await Promise.all(
        courses.map(async (course) => {
          const response = await fetch(
            getCourseInfoEndpoint(course.id, `${semester.name}/${semester.year}`),
            { credentials: "include" }
          );
          if (!response.ok) throw new Error("Course lookup failed");
          return response.json();
        })
      );
      const scheduled = details.map((course) => course.code);
      setResults(
        details.map((course) => ({
          code: course.code,
          prerequisites: course.prerequisites,
          ...checkPrerequisites(course.prerequisites, {
            transcript: completed,
            semester: term,
            scheduled: scheduled.filter((code) => code !== course.code),
          }),
        }))
      );
      setMessage("");
    } catch (error) {
      setMessage("Could not load course details. Please try again.");
    }
  };

  const uploadTranscript = async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    setMessage("Reading transcript...");

    let read: TranscriptCourse[];
    try {
      read = (await dispatch(postTranscript(formData))).courses;
    } catch (error) {
      setMessage("Could not read that file.");
      return;
    }
    if (!read?.length) {
      setMessage("No courses found. Is this your JHU transcript?");
      return;
    }
    await runCheck(read);
  };

  const handleCheck = () => {
    if (courses.length === 0) {
      setMessage("Add courses to your calendar first.");
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pdf";
    input.addEventListener("change", () => {
      if (input.files?.[0]) uploadTranscript(input.files[0]);
    });
    input.click();
  };

  const textStyle = { marginTop: "5px", lineHeight: "1.5", fontSize: "small" };

  const flagged = (results || [])
    .filter((result) => result.status !== "ok")
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  const passed = (results || []).filter((result) => result.status === "ok");

  return (
    <div className="prerequisite-check">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h5 style={{ width: "60%" }}>Prerequisites</h5>
        <button type="button" onClick={handleCheck}>
          Check
        </button>
      </div>

      {!results && !message && (
        <p style={textStyle}>
          Choose your unofficial transcript (PDF) to check the courses on your calendar.
          It is not saved.
        </p>
      )}
      {message && <p style={textStyle}>{message}</p>}

      {flagged.map((result) => (
        <ResultCard key={result.code} result={result} term={term} />
      ))}
      {passed.length > 0 && (
        <div style={cardStyle(STATUS_DISPLAY.ok.color)}>
          <b style={{ color: STATUS_DISPLAY.ok.color }}>OK</b>
          <div style={{ display: "flex", flexWrap: "wrap", columnGap: "12px" }}>
            {passed.map((result) => (
              <span key={result.code}>{result.code}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default PrerequisiteCheck;
