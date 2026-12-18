/** The "Request a demo" mailto link: a prefilled subject and a short body to fill in. */
export function demoRequestHref(email: string): string {
  const subject = 'Evidence AI demo request';
  const body = 'Hi,\n\nI would like to try Evidence AI.\n\nName:\nCompany:\n';
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
