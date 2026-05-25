export function beijingDateParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value])
  );

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
    displayDate: `${parts.year}年${parts.month}月${parts.day}日`
  };
}

export function isSameBeijingDay(dateLike, targetDate = new Date()) {
  const date = parseDate(dateLike);
  if (!date) {
    return false;
  }

  return beijingDateParts(date).date === beijingDateParts(targetDate).date;
}

export function parseDate(dateLike) {
  if (!dateLike) {
    return null;
  }

  const parsed = new Date(dateLike);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
}
