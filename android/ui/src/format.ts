/** Numbers and times as people read them. */
export const megabytes = (bytes: number): string => Math.round(bytes / 1048576).toLocaleString("en-US");
/** Downloads count in millions, as shops and data plans do. */
export const millions = (bytes: number): string => Math.round(bytes / 1e6).toLocaleString("en-US");
export const gigabytes = (mb: number): string => `${(mb / 1024).toFixed(1)} GB`;
export const milliseconds = (value: number): string => `${Math.round(value).toLocaleString("en-US")} ms`;

export function duration(ms: number): string {
    const seconds = Math.max(1, Math.round(ms / 1000));
    return seconds < 100 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`;
}

export const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
