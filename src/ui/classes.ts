export function classes(base: string, extra?: string) {
  return extra ? base + ' ' + extra : base
}
