import type { Duration } from '../types/shared.type';

/** Sum the fields of a {@link Duration} in milliseconds. */
export function durationToMs({ hours = 0, minutes = 0, seconds = 0 }: Duration): number {
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}
