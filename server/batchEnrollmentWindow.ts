// Date-only enrollment windows use the training business's Asia/Kolkata calendar.
export function trainingCalendarDay(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateEnrollmentWindow(open: unknown, close: unknown): { open: string; close: string } {
  if (!validDay(open) || !validDay(close)) throw new Error('Enrollment opening and closing dates must be valid dates.');
  if (open > close) throw new Error('Enrollment closing date must be on or after opening date.');
  return { open, close };
}

// New batches open today by default and close at class start (or today for
// an already-started batch). Explicit dates are always honored.
export function newEnrollmentWindow(classStart: string, open?: unknown, close?: unknown, today = trainingCalendarDay()) {
  if (!validDay(classStart) || !validDay(today)) throw new Error('Valid class start and current dates are required.');
  return validateEnrollmentWindow(open ?? today, close ?? (classStart > today ? classStart : today));
}
