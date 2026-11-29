"""External API answers are untrusted: impossible values become null (docs/SECURITY.md section 3).

python -m unittest jobs.tests.test_api_ranges
"""
import unittest

from jobs.collect_buoy import entry_to_row
from jobs.collect_forecast import plausible


class OpenMeteoRangeTest(unittest.TestCase):
    def test_kept(self):
        for var, x in (("wave_height", 1.2), ("swell_wave_period", 12), ("wind_direction_10m", 350),
                       ("sea_level_height_msl", -0.5), ("weather_code", 95), ("temperature_2m", -3)):
            self.assertEqual(plausible(var, x), x, var)

    def test_dropped(self):
        for var, x in (("wave_height", -1), ("wave_height", 1e30), ("wave_height", float("nan")),
                       ("wave_height", float("inf")), ("swell_wave_period", 400),
                       ("wind_speed_10m", "fast"), ("wind_speed_10m", True),
                       ("precipitation_probability", 140), ("temperature_2m", 999), ("cape", -5)):
            self.assertIsNone(plausible(var, x), (var, x))


class PortusRangeTest(unittest.TestCase):
    def test_bad_values_null(self):
        row = entry_to_row("vilanova", "1731", {"fecha": "2026-11-29 10:00:00.0", "datos": [
            {"paramEseoo": "Hm0", "valor": "99", "factor": 1},
            {"paramEseoo": "Tp", "valor": "8.5", "factor": 1},
            {"paramEseoo": "WindSpeed", "valor": "inf", "factor": 1},
            {"paramEseoo": "MeanDir", "valor": "180", "factor": 0}]})
        self.assertIsNone(row["wave_height"])
        self.assertEqual(row["wave_period"], 8.5)
        self.assertIsNone(row["wind_speed"])
        self.assertEqual(row["wave_direction"], 180)


if __name__ == "__main__":
    unittest.main()
