export const ACCEPTED_FRD_EXTENSIONS = [".pdf", ".docx", ".md", ".txt"] as const;
export const TEXT_FRD_EXTENSIONS = [".md", ".txt"] as const;
export const MAX_FRD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_STORAGE_STATE_BYTES = 2 * 1024 * 1024;

export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i === -1 ? "" : name.slice(i).toLowerCase();
}

export function isAcceptedFrd(name: string): boolean {
  return (ACCEPTED_FRD_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

export function isTextFrd(name: string): boolean {
  return (TEXT_FRD_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

/** Returns an error message, or null when the URL is a usable http(s) URL. */
export function validateTargetUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "Enter the URL of the website to test.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "That doesn't look like a valid URL (include https://).";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Only http:// and https:// URLs are supported.";
  if (!url.hostname || (!url.hostname.includes(".") && url.hostname !== "localhost")) return "The URL needs a full hostname (e.g. www.example.com).";
  return null;
}

/** Light structural check for a Playwright storageState.json export. */
export function validateStorageState(text: string): string | null {
  try {
    const data: unknown = JSON.parse(text);
    if (typeof data !== "object" || data === null) return "storageState must be a JSON object.";
    const obj = data as Record<string, unknown>;
    if (!Array.isArray(obj.cookies) || !Array.isArray(obj.origins)) {
      return "storageState.json must contain \"cookies\" and \"origins\" arrays (Playwright format).";
    }
    return null;
  } catch {
    return "storageState.json is not valid JSON.";
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
