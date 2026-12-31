import type { Locale } from "../i18n";

type SchedulePhrases = {
  minute: string;
  minutes: (count: string) => string;
  hour: string;
  hours: (count: string) => string;
  day: string;
  days: (count: string) => string;
  dayAt: (at: string) => string;
  weekdaysAt: (at: string) => string;
  /** One phrase for each day, Sunday first, because some languages inflect it. */
  weekly: readonly [string, string, string, string, string, string, string];
  weeklyAt: (day: string, at: string) => string;
  monthlyAt: (day: string, at: string) => string;
  today: string;
  tomorrow: string;
};

const PHRASES: Record<Locale, SchedulePhrases> = {
  en: {
    minute: "Every minute",
    minutes: (count) => `Every ${count} minutes`,
    hour: "Every hour",
    hours: (count) => `Every ${count} hours`,
    day: "Every day",
    days: (count) => `Every ${count} days`,
    dayAt: (at) => `Every day at ${at}`,
    weekdaysAt: (at) => `Weekdays at ${at}`,
    weekly: [
      "Every Sunday",
      "Every Monday",
      "Every Tuesday",
      "Every Wednesday",
      "Every Thursday",
      "Every Friday",
      "Every Saturday",
    ],
    weeklyAt: (day, at) => `${day} at ${at}`,
    monthlyAt: (day, at) => `Day ${day} of each month at ${at}`,
    today: "today",
    tomorrow: "tomorrow",
  },
  "pt-BR": {
    minute: "A cada minuto",
    minutes: (count) => `A cada ${count} minutos`,
    hour: "A cada hora",
    hours: (count) => `A cada ${count} horas`,
    day: "Todo dia",
    days: (count) => `A cada ${count} dias`,
    dayAt: (at) => `Todo dia às ${at}`,
    weekdaysAt: (at) => `De segunda a sexta às ${at}`,
    weekly: [
      "Todo domingo",
      "Toda segunda",
      "Toda terça",
      "Toda quarta",
      "Toda quinta",
      "Toda sexta",
      "Todo sábado",
    ],
    weeklyAt: (day, at) => `${day} às ${at}`,
    monthlyAt: (day, at) => `Todo dia ${day} às ${at}`,
    today: "hoje",
    tomorrow: "amanhã",
  },
  es: {
    minute: "Cada minuto",
    minutes: (count) => `Cada ${count} minutos`,
    hour: "Cada hora",
    hours: (count) => `Cada ${count} horas`,
    day: "Todos los días",
    days: (count) => `Cada ${count} días`,
    dayAt: (at) => `Todos los días a las ${at}`,
    weekdaysAt: (at) => `De lunes a viernes a las ${at}`,
    weekly: [
      "Todos los domingos",
      "Todos los lunes",
      "Todos los martes",
      "Todos los miércoles",
      "Todos los jueves",
      "Todos los viernes",
      "Todos los sábados",
    ],
    weeklyAt: (day, at) => `${day} a las ${at}`,
    monthlyAt: (day, at) => `El día ${day} de cada mes a las ${at}`,
    today: "hoy",
    tomorrow: "mañana",
  },
  fr: {
    minute: "Toutes les minutes",
    minutes: (count) => `Toutes les ${count} minutes`,
    hour: "Toutes les heures",
    hours: (count) => `Toutes les ${count} heures`,
    day: "Tous les jours",
    days: (count) => `Tous les ${count} jours`,
    dayAt: (at) => `Tous les jours à ${at}`,
    weekdaysAt: (at) => `Du lundi au vendredi à ${at}`,
    weekly: [
      "Tous les dimanches",
      "Tous les lundis",
      "Tous les mardis",
      "Tous les mercredis",
      "Tous les jeudis",
      "Tous les vendredis",
      "Tous les samedis",
    ],
    weeklyAt: (day, at) => `${day} à ${at}`,
    monthlyAt: (day, at) => `Le ${day} de chaque mois à ${at}`,
    today: "aujourd'hui",
    tomorrow: "demain",
  },
  de: {
    minute: "Jede Minute",
    minutes: (count) => `Alle ${count} Minuten`,
    hour: "Jede Stunde",
    hours: (count) => `Alle ${count} Stunden`,
    day: "Jeden Tag",
    days: (count) => `Alle ${count} Tage`,
    dayAt: (at) => `Jeden Tag um ${at}`,
    weekdaysAt: (at) => `Montag bis Freitag um ${at}`,
    weekly: [
      "Jeden Sonntag",
      "Jeden Montag",
      "Jeden Dienstag",
      "Jeden Mittwoch",
      "Jeden Donnerstag",
      "Jeden Freitag",
      "Jeden Samstag",
    ],
    weeklyAt: (day, at) => `${day} um ${at}`,
    monthlyAt: (day, at) => `Am ${day}. jedes Monats um ${at}`,
    today: "heute",
    tomorrow: "morgen",
  },
  ru: {
    minute: "Каждую минуту",
    minutes: (count) => `Каждые ${count} мин.`,
    hour: "Каждый час",
    hours: (count) => `Каждые ${count} ч.`,
    day: "Каждый день",
    days: (count) => `Каждые ${count} дн.`,
    dayAt: (at) => `Каждый день в ${at}`,
    weekdaysAt: (at) => `По будням в ${at}`,
    weekly: [
      "Каждое воскресенье",
      "Каждый понедельник",
      "Каждый вторник",
      "Каждую среду",
      "Каждый четверг",
      "Каждую пятницу",
      "Каждую субботу",
    ],
    weeklyAt: (day, at) => `${day} в ${at}`,
    monthlyAt: (day, at) => `Каждое ${day}-е число месяца в ${at}`,
    today: "сегодня",
    tomorrow: "завтра",
  },
  ja: {
    minute: "毎分",
    minutes: (count) => `${count} 分ごと`,
    hour: "毎時",
    hours: (count) => `${count} 時間ごと`,
    day: "毎日",
    days: (count) => `${count} 日ごと`,
    dayAt: (at) => `毎日 ${at}`,
    weekdaysAt: (at) => `平日 ${at}`,
    weekly: [
      "毎週日曜日",
      "毎週月曜日",
      "毎週火曜日",
      "毎週水曜日",
      "毎週木曜日",
      "毎週金曜日",
      "毎週土曜日",
    ],
    weeklyAt: (day, at) => `${day} ${at}`,
    monthlyAt: (day, at) => `毎月 ${day} 日 ${at}`,
    today: "今日",
    tomorrow: "明日",
  },
  "zh-CN": {
    minute: "每分钟",
    minutes: (count) => `每 ${count} 分钟`,
    hour: "每小时",
    hours: (count) => `每 ${count} 小时`,
    day: "每天",
    days: (count) => `每 ${count} 天`,
    dayAt: (at) => `每天 ${at}`,
    weekdaysAt: (at) => `工作日 ${at}`,
    weekly: ["每周日", "每周一", "每周二", "每周三", "每周四", "每周五", "每周六"],
    weeklyAt: (day, at) => `${day} ${at}`,
    monthlyAt: (day, at) => `每月 ${day} 日 ${at}`,
    today: "今天",
    tomorrow: "明天",
  },
  "zh-TW": {
    minute: "每分鐘",
    minutes: (count) => `每 ${count} 分鐘`,
    hour: "每小時",
    hours: (count) => `每 ${count} 小時`,
    day: "每天",
    days: (count) => `每 ${count} 天`,
    dayAt: (at) => `每天 ${at}`,
    weekdaysAt: (at) => `平日 ${at}`,
    weekly: ["每週日", "每週一", "每週二", "每週三", "每週四", "每週五", "每週六"],
    weeklyAt: (day, at) => `${day} ${at}`,
    monthlyAt: (day, at) => `每月 ${day} 日 ${at}`,
    today: "今天",
    tomorrow: "明天",
  },
};

function clock(hour: string, minute: string): string {
  return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

/**
 * Turn a Hermes cron expression into a short phrase in the app's language.
 * Strings that are already prose, or expressions this does not recognize, are returned unchanged.
 */
export function humanizeSchedule(schedule: string, locale: Locale = "en"): string {
  const text = schedule.trim();
  const phrases = PHRASES[locale];
  const every = text.match(/^every\s+(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)$/i);
  if (every) {
    const count = every[1] ?? "1";
    const unit = (every[2] ?? "m").toLowerCase();
    if (unit.startsWith("m")) return phrases.minutes(count);
    if (unit.startsWith("h")) return count === "1" ? phrases.hour : phrases.hours(count);
    return count === "1" ? phrases.day : phrases.days(count);
  }

  const parts = text.split(/\s+/);
  if (parts.length !== 5) return text;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
  if (!minute || !hour || !dayOfMonth || month !== "*" || !dayOfWeek) return text;

  if (hour === "*" && dayOfMonth === "*" && dayOfWeek === "*") {
    if (/^\*\/\d+$/.test(minute)) return phrases.minutes(minute.slice(2));
    if (minute === "*") return phrases.minute;
    if (minute === "0") return phrases.hour;
  }
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return text;
  const at = clock(hour, minute);
  if (dayOfMonth === "*") {
    if (dayOfWeek === "*") return phrases.dayAt(at);
    if (dayOfWeek === "1-5") return phrases.weekdaysAt(at);
    const day = /^\d$/.test(dayOfWeek) ? phrases.weekly[Number(dayOfWeek)] : undefined;
    return day ? phrases.weeklyAt(day, at) : text;
  }
  if (/^\d+$/.test(dayOfMonth) && dayOfWeek === "*") return phrases.monthlyAt(dayOfMonth, at);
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
  locale: Locale,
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
  if (day === dayKey(now)) return `${PHRASES[locale].today} ${time}`;
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  if (day === dayKey(tomorrow)) return `${PHRASES[locale].tomorrow} ${time}`;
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
