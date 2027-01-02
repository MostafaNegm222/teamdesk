import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'TeamDesk',
  description: 'Time off and payroll for one company: requests, balances, Egyptian salary tax, printable reports.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="masthead">
          <a href="/" className="brand">
            TeamDesk
          </a>
          <span className="tagline">Time off and payroll, one workspace per company</span>
        </header>
        {children}
        <footer className="footer">
          Demo project: accounts are real (bcrypt, server-side sessions, confirmed email, password reset). Email
          delivery runs in demo mode, so the confirmation, reset and invitation links are shown on the page instead of
          being sent.
        </footer>
      </body>
    </html>
  );
}
