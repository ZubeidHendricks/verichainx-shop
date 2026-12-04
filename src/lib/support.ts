// The address people write to for help and privacy requests. Set SUPPORT_EMAIL in the deployment;
// the support and privacy pages hide the address until it is set.
export function supportEmail(): string | undefined {
  const value = process.env.SUPPORT_EMAIL?.trim();
  return value || undefined;
}
