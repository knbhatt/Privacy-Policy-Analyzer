import type { ReactNode } from "react";

export const metadata = {
  title: "Privacy Policy Analyzer",
  description: "Serverless privacy policy summarizer + risk classifier"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, Segoe UI, Arial, sans-serif", margin: 0 }}>
        {children}
      </body>
    </html>
  );
}

