const PT_DAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ZH_DAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function clock(hour: string, minute: string): string {
  return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

function weekday(token: string, locale: "pt-BR" | "en" | "zh-CN"): string | null {
  if (!/^\d$/.test(token)) return null;
  const index = Number(token);
  if (index < 0 || index > 6) return null;
  return (locale === "pt-BR" ? PT_DAYS : locale === "zh-CN" ? ZH_DAYS : EN_DAYS)[index] ?? null;
}

/**
 * Turn a Hermes cron expression into a short pt-BR, zh-CN or English phrase.
 * Strings that are already prose, or expressions this does not recognize, are returned unchanged.
 */
export function humanizeSchedule(
  schedule: string,
  locale: "pt-BR" | "en" | "zh-CN" = "en",
): string {
  const text = schedule.trim();
  const every = text.match(/^every\s+(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)$/i);
  if (every) {
    const count = every[1] ?? "1";
    const unit = (every[2] ?? "m").toLowerCase();
    const pt = locale === "pt-BR";
    const zh = locale === "zh-CN";
    if (unit.startsWith("m"))
      return pt ? `A cada ${count} minutos` : zh ? `每 ${count} 分钟` : `Every ${count} minutes`;
    if (unit.startsWith("h")) {
      if (count === "1") return pt ? "A cada hora" : zh ? "每小时" : "Every hour";
      return pt ? `A cada ${count} horas` : zh ? `每 ${count} 小时` : `Every ${count} hours`;
    }
    if (count === "1") return pt ? "Todo dia" : zh ? "每天" : "Every day";
    return pt ? `A cada ${count} dias` : zh ? `每 ${count} 天` : `Every ${count} days`;
  }

  const parts = text.split(/\s+/);
  if (parts.length !== 5) return text;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
  if (!minute || !hour || !dayOfMonth || month !== "*" || !dayOfWeek) return text;
  const pt = locale === "pt-BR";
  const zh = locale === "zh-CN";

  if (minute.startsWith("*/") && hour === "*" && dayOfMonth === "*" && dayOfWeek === "*") {
    const count = minute.slice(2);
    if (/^\d+$/.test(count))
      return pt ? `A cada ${count} minutos` : zh ? `每 ${count} 分钟` : `Every ${count} minutes`;
  }
  if (minute === "*" && hour === "*" && dayOfMonth === "*" && dayOfWeek === "*") {
    return pt ? "A cada minuto" : zh ? "每分钟" : "Every minute";
  }
  if (minute === "0" && hour === "*" && dayOfMonth === "*" && dayOfWeek === "*") {
    return pt ? "A cada hora" : zh ? "每小时" : "Every hour";
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && dayOfMonth === "*") {
    const at = clock(hour, minute);
    if (dayOfWeek === "*")
      return pt ? `Todo dia às ${at}` : zh ? `每天 ${at}` : `Every day at ${at}`;
    if (dayOfWeek === "1-5")
      return pt ? `De segunda a sexta às ${at}` : zh ? `工作日 ${at}` : `Weekdays at ${at}`;
    const day = weekday(dayOfWeek, locale);
    if (day) return pt ? `Toda ${day} às ${at}` : zh ? `每${day} ${at}` : `Every ${day} at ${at}`;
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && /^\d+$/.test(dayOfMonth) && dayOfWeek === "*") {
    const at = clock(hour, minute);
    return pt
      ? `Todo dia ${dayOfMonth} às ${at}`
      : zh
        ? `每月 ${dayOfMonth} 日 ${at}`
        : `Day ${dayOfMonth} of each month at ${at}`;
  }
  return text;
}

export function formatWhen(value: string | number | null | undefined, locale: string): string {
  if (value == null || value === "") return "";
  const date =
    typeof value === "number" ? new Date(value > 1e12 ? value : value * 1000) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(date);
}

/** "hoje 13:00" / "amanhã 13:00", then "qua. 13:00" within a week, then "24/12 13:00". Another year keeps the full date. */
export function nextRunPhrase(
  value: string | number | null | undefined,
  locale: "pt-BR" | "en" | "zh-CN",
  now = new Date(),
  timeZone?: string,
): string {
  if (value == null || value === "") return "";
  const date =
    typeof value === "number" ? new Date(value > 1e12 ? value : value * 1000) : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const dayKey = (target: Date) =>
    new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    }).format(target);
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(date);
  const day = dayKey(date);
  if (day === dayKey(now))
    return locale === "pt-BR"
      ? `hoje ${time}`
      : locale === "zh-CN"
        ? `今天 ${time}`
        : `today ${time}`;
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  if (day === dayKey(tomorrow))
    return locale === "pt-BR"
      ? `amanhã ${time}`
      : locale === "zh-CN"
        ? `明天 ${time}`
        : `tomorrow ${time}`;
  const ahead = date.getTime() - now.getTime();
  if (ahead > 0 && ahead < 7 * 24 * 60 * 60 * 1000) {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone }).format(date);
    return `${weekday} ${time}`;
  }
  const sameYear =
    new Intl.DateTimeFormat("en-CA", { year: "numeric", timeZone }).format(date) ===
    new Intl.DateTimeFormat("en-CA", { year: "numeric", timeZone }).format(now);
  if (!sameYear) return formatWhen(value, locale);
  const dayMonth = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    timeZone,
  }).format(date);
  return `${dayMonth} ${time}`;
}

export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (minutes <= 0) return `${rest}s`;
  if (minutes < 60) return `${minutes}min ${rest.toString().padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${(minutes % 60).toString().padStart(2, "0")}min`;
}
