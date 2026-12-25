from django.test import SimpleTestCase

from course_history.views import parse_transcript

# made-up rows in the order PDF text extraction produces them
TEXT = """
Fall 2023
Advanced Placement Examination
MATH
Calculus BC   AS.110.108
Q
4.0
Fall 2024
Computer Science
EN
CSCI
601.226
Data Structures
EQ
B+
4.0
4.0
13.2
EN
CLED
661.110
Prof Writing and Comm
S
A
*
3.0
3.0
12.0
Spring 2025
EN
CSCI
601.497
Human-Centered Robotics Models &
Algos
E
X
0.0
0.0
0.0
"""


class ParseTranscriptTest(SimpleTestCase):
    def test_reads_code_grade_and_term(self):
        courses = [(c["code"], c["grade"], c["term"]) for c in parse_transcript(TEXT)]

        self.assertEqual(
            courses,
            [
                ("AS.110.108", None, "Fall 2023"),
                ("EN.601.226", "B+", "Fall 2024"),
                ("EN.661.110", "A", "Fall 2024"),
                ("EN.601.497", "X", "Spring 2025"),
            ],
        )
