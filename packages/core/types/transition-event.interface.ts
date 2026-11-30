/**
 * Defines the structure of a transition event in a workflow definition. This includes the following properties:
 * - `event`: The event, or events, that trigger the transition.
 * - `from`: The state, or states, that the workflow is transitioning from.
 * - `to`: The state that the workflow is transitioning to.
 * - `conditions`: An optional array of conditions to be checked during the transition.
 */
export interface WorkflowTransition<T, Event, State = string, P = unknown> {
  event: Event | Event[];
  from: State | State[];
  to: State;
  conditions?: ((entity: T, payload?: P) => boolean)[];
}
