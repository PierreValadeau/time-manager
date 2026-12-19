// Placeholder until a mail provider is wired: the link is only logged outside production, (KAN-64)
// so a secret token never ends up in production logs
// In production, both functions throw so that the caller logs the failure
export async function sendSetupLink(email: string, link: string): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('No mail provider configured');
  console.info(`[mail] Password setup link for ${email}: ${link}`);
}

export async function sendResetLink(email: string, link: string): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('No mail provider configured');
  console.info(`[mail] Password reset link for ${email}: ${link}`);
}
