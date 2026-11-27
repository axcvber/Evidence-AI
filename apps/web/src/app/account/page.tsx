import { ROUTES } from '@evidence/shared';
import { redirect } from 'next/navigation';

export default function AccountPage() {
  redirect(ROUTES.ACCOUNT.PROFILE);
}
