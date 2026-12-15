/**
 * Profile names change through `PATCH /api/profiles/{name}`, the same route
 * the webapp uses. `default` only updates its display name; every other
 * profile changes its canonical id.
 */

export function profileNameEditable(name: string): boolean {
  void name;
  return true;
}

export function profileNameNote(name: string): "default" | "id" {
  return name === "default" ? "default" : "id";
}

export function profileNameField(profile: { name: string; display_name?: string }): string {
  if (profile.name === "default") return (profile.display_name || profile.name).trim();
  return profile.name;
}

export function displayNameProblem(input: string): "empty" | "long" | null {
  const name = input.trim();
  if (!name) return "empty";
  if (name.length > 64) return "long";
  return null;
}
