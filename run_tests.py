"""
Run all the automated tests:

    python run_tests.py

They use temporary data and never touch your shop. It takes about 25 seconds.
"""

import os
import sys
import unittest

ROOT = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.join(ROOT, "tests")

if __name__ == "__main__":
    sys.path.insert(0, ROOT)
    suite = unittest.defaultTestLoader.discover(TESTS, top_level_dir=TESTS)
    result = unittest.TextTestRunner(verbosity=1).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)
