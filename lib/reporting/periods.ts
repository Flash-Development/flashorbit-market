import { ReportingInputError } from "@/lib/reporting/errors";
import type { ReportingPeriod, ReportingPreset } from "@/lib/reporting/types";

const DATE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  const cached = DATE_FORMATTER_CACHE.get(timezone);
  if (cached) return cached;
  const value = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  DATE_FORMATTER_CACHE.set(timezone, value);
  return value;
}

function civilParts(date: Date, timezone: string) {
  const parts = formatter(timezone).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day") };
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function civilDate(date: Date, timezone: string) {
  const { year, month, day } = civilParts(date, timezone);
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseCivilDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new ReportingInputError("Invalid reporting date.");
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function addCivilDays(value: string, days: number) {
  const { year, month, day } = parseCivilDate(value);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function resolveLocalMidnight(value: string, timezone: string) {
  const { year, month, day } = parseCivilDate(value);
  for (let hours = -36; hours <= 36; hours += 1) {
    const candidate = new Date(
      Date.UTC(year, month - 1, day, hours, 0, 0, 0),
    );
    const parts = civilParts(candidate, timezone);
    if (
      parts.year === year &&
      parts.month === month &&
      parts.day === day
    ) {
      let earliest: Date | null = null;
      for (let closeHours = hours - 1; closeHours <= hours + 1; closeHours += 1) {
        for (let minute = 0; minute < 60; minute += 1) {
          const closeCandidate = new Date(
            Date.UTC(year, month - 1, day, closeHours, minute, 0, 0),
          );
          const closeParts = civilParts(closeCandidate, timezone);
          if (
            closeParts.year === year &&
            closeParts.month === month &&
            closeParts.day === day &&
            (!earliest || closeCandidate < earliest)
          ) {
            earliest = closeCandidate;
          }
        }
      }
      if (earliest) return earliest;
    }
  }
  throw new ReportingInputError("Reporting timezone could not resolve local midnight.");
}

export function validatePreset(value: unknown): ReportingPreset {
  if (value === "today" || value === "7d" || value === "30d" || value === "90d") {
    return value;
  }
  throw new ReportingInputError("Choose a valid reporting period.");
}

export function resolveReportingPeriod(
  timezone: string,
  preset: ReportingPreset,
  now = new Date(),
): ReportingPeriod {
  let resolvedTimezone = timezone?.trim() || "Africa/Lagos";
  let timezoneFallback = false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: resolvedTimezone });
  } catch {
    resolvedTimezone = "UTC";
    timezoneFallback = true;
  }

  const today = civilDate(now, resolvedTimezone);
  const days = preset === "today" ? 1 : preset === "7d" ? 7 : preset === "30d" ? 30 : 90;
  const firstDate = addCivilDays(today, -(days - 1));
  const endDate = addCivilDays(today, 1);
  const from = resolveLocalMidnight(firstDate, resolvedTimezone);
  const toExclusive = resolveLocalMidnight(endDate, resolvedTimezone);
  const dates: string[] = [];
  for (let index = 0; index < days; index += 1) {
    dates.push(addCivilDays(firstDate, index));
  }
  return {
    preset,
    timezone: resolvedTimezone,
    timezoneFallback,
    from,
    toExclusive,
    dates,
  };
}
