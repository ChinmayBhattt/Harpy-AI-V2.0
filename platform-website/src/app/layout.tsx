import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Harpy AI — The Operating Layer for Agent Harnesses',
  description: 'Skills, memory, planning, and security for Harpy AI coding agents.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
