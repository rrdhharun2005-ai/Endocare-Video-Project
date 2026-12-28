import type { Channel, Department } from './types.ts';

/** The channels a case records: those its procedure was set up with, or all of the department's. */
export function channelsFor(department: Department | undefined, procedure: string): Channel[] {
  if (department == null) return [];
  const wanted = department.procedures?.find(({ name }) => name.trim().toLowerCase() === procedure.trim().toLowerCase())?.channelIds ?? [];
  return wanted.length === 0 ? department.channels : department.channels.filter(({ id }) => wanted.includes(id));
}
