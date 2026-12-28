import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'TeamDesk',
  description: 'Time off across workspaces: requests, approvals, balances.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="masthead">
          <a href="/" className="brand">
            TeamDesk
          </a>
          <span className="tagline">Time off, one workspace at a time</span>
        </header>
        {children}
        <footer className="footer">
          Demo project: accounts are real (bcrypt + server-side sessions), but there is no password reset or email
          verification.
        </footer>
      </body>
    </html>
  );
}
