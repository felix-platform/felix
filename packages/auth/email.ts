export function normalizeEmail(input: unknown) {
  if (typeof input !== "string") return;
  const email = input.trim().toLowerCase();
  if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return email;
}
