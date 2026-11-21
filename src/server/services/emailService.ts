export interface AuthEmailPayload {
  to: string;
  subject: string;
  text: string;
  html?: string;
  kind?: 'verification' | 'reset-password';
  url?: string;
}

export type EmailSender = (payload: AuthEmailPayload) => Promise<void>;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildVerificationEmail(
  to: string,
  url: string,
  username?: string | null
): AuthEmailPayload {
  const greeting = username ? `Hi ${username},` : 'Hi,';
  const safeGreeting = escapeHtml(greeting);
  const safeUrl = escapeHtml(url);

  return {
    to,
    kind: 'verification',
    url,
    subject: 'Verify your Trinity Arena email',
    text: `${greeting}\n\nVerify your email address by opening this link:\n${url}\n\nIf you did not create a Trinity Arena account, you can ignore this email.`,
    html: `<p>${safeGreeting}</p><p>Verify your Trinity Arena email address by clicking below:</p><p><a href="${safeUrl}">Verify Email</a></p><p>If you did not create an account, you can ignore this email.</p>`,
  };
}

export function buildResetPasswordEmail(
  to: string,
  url: string,
  username?: string | null
): AuthEmailPayload {
  const greeting = username ? `Hi ${username},` : 'Hi,';
  const safeGreeting = escapeHtml(greeting);
  const safeUrl = escapeHtml(url);

  return {
    to,
    kind: 'reset-password',
    url,
    subject: 'Reset your Trinity Arena password',
    text: `${greeting}\n\nReset your password by opening this link:\n${url}\n\nIf you did not request a password reset, you can ignore this email.`,
    html: `<p>${safeGreeting}</p><p>Reset your Trinity Arena password by clicking below:</p><p><a href="${safeUrl}">Reset Password</a></p><p>If you did not request this, you can ignore this email.</p>`,
  };
}

export const EMAIL_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Sends transactional auth emails via Resend when RESEND_API_KEY is configured,
 * and falls back to structured console logging during local development.
 */
export async function sendAuthEmail(payload: AuthEmailPayload): Promise<void> {
  const apiKey = (process.env.RESEND_API_KEY ?? '').trim();
  if (apiKey) {
    const from =
      (process.env.EMAIL_FROM ?? '').trim() ||
      'Trinity Arena <onboarding@resend.dev>';

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [payload.to],
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      }),
      signal: AbortSignal.timeout(EMAIL_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Failed to send email via Resend (${response.status}): ${errorText}`
      );
    }
    return;
  }

  if (!process.env.VITEST) {
    console.info(
      `[Email:dev] to=${payload.to} subject="${payload.subject}"` +
        (payload.url ? ` url=${payload.url}` : '')
    );
  }
}
