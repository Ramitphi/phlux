// Public agent profile (WP-46): /<handle> → <handle>.phluxtrade.eth. Static routes (invest,
// portfolio, …) win over this dynamic segment; anything that is not a valid handle is a 404.
import { notFound } from 'next/navigation';
import { ProfileView } from '@/components/ProfileView';
import { ensFor } from '@/lib/ens';
import { isHandle } from '@/lib/profile';

type Params = Promise<{ handle: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const { handle } = await params;
  return { title: isHandle(handle) ? `${ensFor(handle)} · Phlux` : 'Phlux' };
}

export default async function AgentProfilePage({ params }: { params: Params }) {
  const { handle } = await params;
  if (!isHandle(handle)) notFound();
  return <ProfileView handle={handle} />;
}
