"""Standalone contract check. Run with the DeID adapter dependencies."""

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deid"))
import service
from app.deid import recognizers


class TimingContract(unittest.TestCase):
    def test_one_detection_per_submission(self):
        text = "😀 Email: synthetic@example.invalid"
        for mode in service.ENGINES:
            with patch.object(recognizers, "_spacy_entities", wraps=recognizers._spacy_entities) as call:
                result = service._analyse(text, mode)
            self.assertEqual(call.call_count, 1)
            self.assertEqual(result["detector_passes"], 1)
            self.assertGreaterEqual(result["time_ms"], result["engine_ms"])
            self.assertNotIn(service.SALT, str(result))
            for entity in result["entities"]:
                start, end = entity["span"]
                self.assertEqual(entity["surface"], text[start:end])

    def test_multilingual_field_boundaries(self):
        text = "😀\nΌνομα: Μαρία Δείγμα\nΤηλέφωνο: +30 210 000 0000\nDirección: Calle Prueba 12"
        response = service._analyse(text, "redact")
        for field in ("Μαρία Δείγμα", "+30 210 000 0000", "Calle Prueba 12"):
            self.assertNotIn(field, response["result_text"])
            self.assertIn(field, [r["surface"] for r in response["entities"]])
        self.assertIn("Όνομα:", response["result_text"])


if __name__ == "__main__":
    unittest.main()
