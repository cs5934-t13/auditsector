"""Tests for the user-facing failure sentences shown next to a schedule.

These are the words an operator reads when a scan goes wrong, so they are worth
pinning: the important property is that a *partial* failure is never described
as a total one.
"""

import unittest

from blueprints.schedules import FAILURE_MESSAGES


class FailureMessageTests(unittest.TestCase):
    def test_every_code_has_a_sentence(self):
        for code in (
            "UNSUPPORTED_SOURCE",
            "SOURCE_UNREADABLE",
            "SCAN_TIMEOUT",
            "SCAN_FAILED",
        ):
            with self.subTest(code=code):
                self.assertTrue(FAILURE_MESSAGES[code].strip())

    def test_partial_failures_say_so(self):
        """A crawl commits what it read before raising, so the source may well
        hold most of its reports. "Couldn't read reports from this source"
        claimed total failure while dozens had been stored."""
        self.assertIn("all reports", FAILURE_MESSAGES["SOURCE_UNREADABLE"])
        self.assertIn("some reports", FAILURE_MESSAGES["SCAN_FAILED"])

    def test_partial_failures_say_what_survived(self):
        """The reader's next question is 'did I lose anything?'."""
        for code in ("SOURCE_UNREADABLE", "SCAN_FAILED", "SCAN_TIMEOUT"):
            with self.subTest(code=code):
                self.assertIn("kept", FAILURE_MESSAGES[code])

    def test_timeout_says_it_was_stopped(self):
        self.assertIn("stopped", FAILURE_MESSAGES["SCAN_TIMEOUT"])

    def test_no_sentence_leaks_implementation_detail(self):
        """The raw worker text names interpreter paths and argv; the sentence
        must not be built from it."""
        for code, message in FAILURE_MESSAGES.items():
            with self.subTest(code=code):
                self.assertNotIn("python", message.lower())
                self.assertNotIn("exit status", message.lower())
                self.assertNotIn(".venv", message)

    def test_unsupported_source_offers_a_next_step(self):
        """Terminal failure: the operator needs an action, not "try again"."""
        message = FAILURE_MESSAGES["UNSUPPORTED_SOURCE"]
        self.assertIn("Remove it", message)
        self.assertNotIn("try again", message.lower())


if __name__ == "__main__":
    unittest.main()
