// EMAIL_PROVIDER: how login codes leave the server.
//   console : dev / tests only, prints the code to the server log (refused when NODE_ENV=production)
//   resend  : https://resend.com HTTP API (RESEND_API_KEY + EMAIL_FROM, e.g. "Blastkart <login@your-domain>")
//   (unset) : no provider. The API answers 503 email_unavailable and the client shows "Email login coming soon".
// A provider is { name, send(to, code): Promise<void> } and throws when the mail was not accepted.

export function createEmailProvider(env = process.env, log = console.log) {
  const kind = (env.EMAIL_PROVIDER || '').toLowerCase();
  if (kind === 'console') {
    if (env.NODE_ENV === 'production') {
      log('[email] EMAIL_PROVIDER=console is ignored in production');
      return null;
    }
    return {
      name: 'console',
      async send(to, code) {
        console.log(`[email] login code for ${to}: ${code}`);
      },
    };
  }
  if (kind === 'resend') {
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
      log('[email] EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM: email login disabled');
      return null;
    }
    return {
      name: 'resend',
      async send(to, code) {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            from: env.EMAIL_FROM,
            to: [to],
            subject: `${code} is your Blastkart code`,
            text: `Your Blastkart Arena code is ${code}\n\nIt expires in 10 minutes. If you did not ask for it, ignore this email.`,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) throw new Error(`resend ${r.status}`);
      },
    };
  }
  if (kind) log(`[email] unknown EMAIL_PROVIDER "${kind}": email login disabled`);
  return null;
}
