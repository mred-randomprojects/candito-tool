/**
 * True while the route is one where reloading the page would cost the lifter
 * their place: an open workout (`#/workout/…`, `#/active/…`) or a
 * free-training day being logged (`#/free-training/<id>`). The free-training
 * list itself (`#/free-training`) is not.
 */
export function isMidWorkoutHash(hash: string): boolean {
  return /^#\/(workout|active|free-training)\//.test(hash);
}
