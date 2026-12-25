from django.http import JsonResponse
from django.views import View
from django.views.decorators.csrf import ensure_csrf_cookie
import fitz
import re


@ensure_csrf_cookie
def csrf_cookie_view(request):
    return JsonResponse({"detail": "CSRF cookie set"})


TERM = re.compile(r"(Fall|Spring|Summer|Intersession) (19|20)\d{2}")
COURSE_NUMBER = re.compile(r"\d{3}\.\d{3}")
CREDITS = re.compile(r"\d+\.\d+")
# transfer and exam credit names the equivalent course after its title
EQUIVALENT = re.compile(r"\b(?:EN|AS|TR)\.\d{3}\.\d{3}\b")


def parse_grade(lines, start):
    """The grade is the last entry before the credits column, ignoring '*' marks."""
    previous = None
    # a title can wrap, but a course row is never longer than this
    for line in lines[start : start + 8]:
        if CREDITS.fullmatch(line):
            return previous
        if line != "*":
            previous = line
    return None


def parse_transcript(text):
    """Returns the courses in a JHU transcript, given the text of all its pages."""
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    courses = []
    term = None

    for i, line in enumerate(lines):
        if TERM.fullmatch(line):
            term = line
        # Hopkins courses are listed as division, department, then number
        elif line in ("AS", "EN") and COURSE_NUMBER.fullmatch(
            "".join(lines[i + 2 : i + 3])
        ):
            courses.append(
                {
                    "code": f"{line}.{lines[i + 2]}",
                    "grade": parse_grade(lines, i + 3),
                    "term": term,
                }
            )
        else:
            for code in EQUIVALENT.findall(line):
                courses.append({"code": code, "grade": None, "term": term})

    return courses


class TranscriptUploadView(View):
    # reads the courses from a transcript; nothing from the file is stored or logged
    def get_course_history(self, file):
        file.seek(0)
        with fitz.open(stream=file.read(), filetype="pdf") as transcript:
            return parse_transcript(
                "\n".join(page.get_text("text") for page in transcript)
            )

    def post(self, request):
        if not request.FILES:
            return JsonResponse({"error": "No file uploaded"}, status=400)
        uploaded_file = request.FILES.get("file")

        # validate the uploaded file
        if not uploaded_file:
            return JsonResponse({"error": "No file uploaded"}, status=400)
        if not uploaded_file.name.endswith(".pdf"):
            return JsonResponse({"error": "File is not a PDF"}, status=400)

        try:
            courses = self.get_course_history(uploaded_file)
            return JsonResponse(
                {
                    "status": "success",
                    "message": "File processed successfully",
                    "courses": courses,
                },
                status=200,
            )
        except Exception:
            return JsonResponse({"error": "Could not read the PDF"}, status=400)
