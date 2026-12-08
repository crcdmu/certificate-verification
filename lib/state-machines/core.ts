/** Shared declarative state-machine transition map type and guard helper. */
export type TransitionMap<S extends string, E extends string> = Readonly<
  Record<S, readonly E[]>
>;

/** Returns true when `eventType` is an explicitly allowed transition from `status`. */
export function isTransitionAllowed<S extends string, E extends string>(
  transitions: TransitionMap<S, E>,
  status: S,
  eventType: E
): boolean {
  return transitions[status].includes(eventType);
}
