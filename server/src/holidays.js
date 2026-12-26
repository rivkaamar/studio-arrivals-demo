// Blocked reporting dates: Jewish holidays and fasts.
// The list comes from the Hebrew calendar (@hebcal/core, Israel). The manager reviews it once a
// year: she can free a day the calendar blocks, or block a day it does not.
import { HebrewCalendar, flags } from '@hebcal/core';
import { all, get, run } from './db.js';

const EREV_BLOCKED = /^Erev (Rosh Hashana|Yom Kippur|Sukkot|Pesach|Shavuot)$/;
const ALSO_BLOCKED = new Set(['Purim', 'Shushan Purim']);
const NOT_BLOCKED = new Set(["Ta'anit Bechorot", "Erev Tish'a B'Av"]);

function stripNiqqud(text) {
  return String(text).replace(/[\u0591-\u05C7]/g, '');
}

function isoOf(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Yom tov, erev chag, chol hamoed, fasts, and Purim, for one Gregorian year.
export function calendarHolidays(year) {
  const events = HebrewCalendar.calendar({
    start: new Date(Number(year), 0, 1),
    end: new Date(Number(year), 11, 31),
    il: true,
    sedrot: false,
    candlelighting: false,
    omer: false,
    noModern: true,
    noRoshChodesh: true,
    noSpecialShabbat: true,
  });
  const byDate = new Map();
  for (const event of events) {
    const desc = event.getDesc();
    const mask = event.getFlags();
    if (NOT_BLOCKED.has(desc)) continue;
    const blocked = (mask & (flags.CHAG | flags.MAJOR_FAST | flags.MINOR_FAST | flags.CHOL_HAMOED)) !== 0
      || EREV_BLOCKED.test(desc)
      || desc.includes('Hoshana Raba')
      || ALSO_BLOCKED.has(desc);
    if (!blocked) continue;
    const date = isoOf(event.getDate().greg());
    const name = stripNiqqud(event.render('he'));
    byDate.set(date, byDate.has(date) ? `${byDate.get(date)}, ${name}` : name);
  }
  return [...byDate.entries()].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
}

// The year's list for review: every calendar day, plus the manager's own choices.
export function holidayList(year) {
  const choices = new Map(all("SELECT date, name, blocked FROM holiday_choices WHERE substr(date, 1, 4) = ?", String(year)).map((row) => [row.date, row]));
  const list = calendarHolidays(year).map((item) => {
    const choice = choices.get(item.date);
    choices.delete(item.date);
    return { ...item, source: 'calendar', blocked: choice ? Boolean(choice.blocked) : true };
  });
  for (const choice of choices.values()) {
    if (choice.blocked) list.push({ date: choice.date, name: choice.name, source: 'manual', blocked: true });
  }
  list.sort((a, b) => a.date.localeCompare(b.date));
  const approved = get('SELECT value FROM settings WHERE name = ?', `holidays_approved_${year}`);
  return { year: String(year), approved_at: approved ? approved.value : null, days: list };
}

// The dates blocked in one month, as the report logic wants them.
export function blockedDates(month) {
  const year = String(month).slice(0, 4);
  return holidayList(year).days.filter((day) => day.blocked && day.date.startsWith(month)).map((day) => day.date);
}

export function setHolidayChoice(date, blocked, name = '') {
  run(
    `INSERT INTO holiday_choices (date, name, blocked) VALUES (?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET blocked = excluded.blocked, name = CASE WHEN excluded.name = '' THEN holiday_choices.name ELSE excluded.name END`,
    date,
    name,
    blocked ? 1 : 0,
  );
}

export function approveHolidays(year) {
  run(
    "INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
    `holidays_approved_${year}`,
    new Date().toISOString(),
  );
}
