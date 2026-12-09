/** Helper trivial para dejar el runner de pruebas funcionando. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
