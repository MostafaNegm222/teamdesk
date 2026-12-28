import { redirect } from 'next/navigation';
import { db } from '../../lib/db';
import { currentUserId } from '../../lib/session';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUserId()) redirect('/');
  const params = await searchParams;
  const people = await db.user.findMany({
    orderBy: { name: 'asc' },
    include: { memberships: { include: { tenant: true } } },
  });

  return (
    <main className="page page--narrow">
      <h1>Sign in</h1>
      <p className="muted">
        This demo has no passwords. Pick a seeded person; the app sets a signed cookie naming them.
      </p>
      {params.error && <p className="banner banner--error">{params.error}</p>}
      <ul className="list">
        {people.map((person) => (
          <li key={person.id} className="item">
            <div>
              <strong>{person.name}</strong>
              <span className="muted"> {person.email}</span>
              <div className="muted small">
                {person.memberships.map((m) => `${m.tenant.name} (${m.role.toLowerCase()})`).join(' · ') || 'no workspace'}
              </div>
            </div>
            <form action="/api/session" method="post">
              <input type="hidden" name="userId" value={person.id} />
              <button type="submit">Sign in</button>
            </form>
          </li>
        ))}
      </ul>
      {people.length === 0 && <p className="empty">No people yet. Run the seed script first.</p>}
    </main>
  );
}
