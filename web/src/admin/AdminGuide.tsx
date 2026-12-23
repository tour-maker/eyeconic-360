// First-time popups for the admin panel: one per tab this person can see.
import { useEffect, useState } from 'react';
import { Coach, type Step } from '../components/Coach';

const ALL: Step[] = [
  { sel: '[data-testid=tab-temple]', title: 'Add temple', text: 'Add a new temple with its pictures.' },
  { sel: '[data-testid=tab-showrooms]', title: 'Workspaces', text: 'Each shop has its own link, catalogue, visitor history and picture limit.' },
  { sel: '[data-testid=tab-users]', title: 'People', text: 'See who can sign in and what they are allowed to do.' },
  { sel: '[data-testid=tab-staff]', title: 'Staff', text: 'Add your team and clients, and set their role.' },
  { sel: '[data-testid=tab-dataset]', title: 'Catalogue', text: 'The materials and products visitors can choose.' },
  { sel: '[data-testid=tab-leads]', title: 'Leads', text: 'Search any visitor and open their designs and history.' },
];

export function AdminGuide({ email }: { email?: string }) {
  const [steps, setSteps] = useState<Step[]>([]);
  // the tabs appear after sign-in has loaded
  useEffect(() => {
    const t = window.setInterval(() => {
      const have = ALL.filter((s) => document.querySelector(s.sel));
      setSteps((old) => (old.length === have.length ? old : have));
    }, 500);
    return () => window.clearInterval(t);
  }, []);
  return steps.length ? <Coach tours={{ admin: steps }} email={email || 'admin'} first /> : null;
}
