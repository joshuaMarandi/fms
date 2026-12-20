/**
 * The timesheet summary tab: days, overtime, night hours, meal allowance days and off-day hours of
 * one employee's month. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { summaryOf, type TsDay } from "../src/lib/timesheet-summary.ts";

const day = (o: Partial<TsDay> & { work_date: string }): TsDay => ({
  day_type: "work", shift: "day", time_in: "06:00", break_from: "10:00", break_to: "11:00", time_out: "14:00",
  total_hours: null, overtime_hours: null, special_overtime_hours: null, ...o,
});

test("timesheet summary of a month", () => {
  const s = summaryOf({
    key: "e1", name: "Driver 1", position: "Driver", employmentNumber: "", leave: [],
    days: [
      day({ work_date: "2026-12-01" }), // Tue, day shift: 7 h
      day({ work_date: "2026-12-02", overtime_hours: 2 }), // Wed, 2 h overtime
      day({ work_date: "2026-12-03", shift: "night", time_in: "22:00", break_from: "02:00", break_to: "03:00", time_out: "06:00" }), // night day
      day({ work_date: "2026-12-05" }), // Sat: weekend day worked
      day({ work_date: "2026-12-06", day_type: "rest" }), // Sun, rest day worked: 7 off-day hours
      day({ work_date: "2026-12-09", day_type: "public_holiday", overtime_hours: 1, special_overtime_hours: 3 }), // Wed, public holiday
      day({ work_date: "2026-12-10", day_type: "absent", time_in: null, break_from: null, break_to: null, time_out: null }),
    ],
  });
  assert.equal(s.normalDays, 4); // 1, 2, 3, 5 (the rest day and the holiday are counted on their own)
  assert.equal(s.holidayDays, 1);
  assert.equal(s.nightDays, 1);
  assert.equal(s.normalOt, 2);
  assert.equal(s.holidayOt, 4);
  assert.equal(s.nightHours, 7);
  assert.equal(s.mealDays, 3); // the night day, Saturday, Sunday
  assert.equal(s.offDayHours, 7);
});
