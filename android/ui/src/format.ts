/** Numbers and times as people read them. */
/** Downloads count in millions, as shops and data plans do. */
export const millions = (bytes: number): string => Math.round(bytes / 1e6).toLocaleString("en-US");
export const gigabytes = (mb: number): string => `${(mb / 1024).toFixed(1)} GB`;

export function duration(ms: number): string {
    const seconds = Math.max(1, Math.round(ms / 1000));
    return seconds < 100 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`;
}

/** Whoever uses this app reads English, but not every English writes its dates the same way. */
const LOCALE = typeof navigator !== "undefined" && navigator.language?.startsWith("en") ? navigator.language : "en-GB";
export const moment = (ms: number): string => new Date(ms).toLocaleString(LOCALE, { dateStyle: "long", timeStyle: "short" });

/** "today", "yesterday" or "on 26 December". */
export function day(when: string | number, now = new Date()): string {
    const date = new Date(when);
    const midnight = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
    const ago = Math.round((midnight(now) - midnight(date)) / 86_400_000);
    if (ago <= 0) return "today";
    if (ago === 1) return "yesterday";
    return `on ${date.toLocaleDateString(LOCALE, { day: "numeric", month: "long", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })}`;
}

export const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
