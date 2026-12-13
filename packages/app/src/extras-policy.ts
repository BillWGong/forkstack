export function isEnabledForMerge(
  enabled: boolean,
  enabledAt: Date | null,
  mergedAt: Date
): boolean {
  return enabled && enabledAt !== null && mergedAt >= enabledAt
}
