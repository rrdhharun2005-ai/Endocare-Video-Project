import type { Patient } from '../../../common/endocare/types.ts';

const two = (value: number) => String(value).padStart(2, '0');

/** 1:05, 12:03, 1:02:03. With tenths: 1:05.3 */
export function clock(seconds: number, tenths = false) {
  const total = tenths ? Math.floor(Math.max(0, seconds) * 10 + 1e-6) / 10 : Math.floor(Math.max(0, seconds) + 1e-6);
  const whole = Math.floor(total);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const text = hours > 0 ? `${hours}:${two(minutes)}:${two(whole % 60)}` : `${minutes}:${two(whole % 60)}`;
  return tenths ? `${text}.${Math.round((total - whole) * 10)}` : text;
}

/** For sentences: 25 s, 4 min, 1 h 12 min */
export function length(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function size(bytes: number) {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  return bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
}

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function day(iso: string) {
  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / 86_400_000);
  if (days === 0) return 'Today';
  return days === 1 ? 'Yesterday' : date.format(new Date(iso));
}
export const timeOfDay = (iso: string) => time.format(new Date(iso));

/** "54 F", "54", "F" or nothing */
export const ageAndSex = ({ age, sex }: Patient) => [age, sex].filter((part) => part != null).join(' ');
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
