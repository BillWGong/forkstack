export function readExpanded(expansionKey: string): string[] | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(expansionKey) ?? 'null')
    return Array.isArray(value) && value.every(name => typeof name === 'string') ? value : null
  } catch {
    return null
  }
}

export function rememberExpanded(expansionKey: string, names: string[]) {
  try {
    localStorage.setItem(expansionKey, JSON.stringify(names))
  } catch {
    // Private browsing or a full quota should not prevent expanding a row.
  }
}
