/**
 * The one name rule for a hiker's full name, shared by the forms and the
 * server so a name reads the same everywhere it is saved or shown.
 *
 * The first letter of every part is put in upper case. A part starts at the
 * beginning of the name and after a space or a hyphen, so "mary-jane" is
 * written "Mary-Jane". Every other character is left exactly as typed: an
 * apostrophe does not start a new part ("o'brien" stays "O'brien"), and
 * letters that are already in upper case stay as they are. Leading and
 * trailing spaces are removed; spaces inside the name are kept.
 *
 * The letter test is Unicode, so international names keep working:
 * "josé" becomes "José" and "łukasz" becomes "Łukasz".
 */
export function formatHikerNameLive(value: string): string {
  return String(value ?? '').replace(/(^|[\s-])(\p{L})/gu, (_match, separator: string, letter: string) => separator + letter.toUpperCase())
}

export function formatHikerName(value: string): string {
  return formatHikerNameLive(String(value ?? '').trim())
}
