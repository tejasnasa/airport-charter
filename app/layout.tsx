import { Geist, Geist_Mono, Inter } from "next/font/google"

import type { Metadata } from "next"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { cn } from "@/lib/utils";

const inter = Inter({subsets:['latin'],variable:'--font-sans'})

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export const metadata: Metadata = {
  title: "Airport Charter — aerodrome chart to georeferenced JSON",
  description:
    "Upload an ICAO aerodrome chart PDF and get georeferenced runways, hot spots, lights, buildings, aprons and stands as JSON, with fitted transform residuals and explicit missing layers.",
  applicationName: "Airport Charter",
  openGraph: {
    title: "Airport Charter — chart to JSON",
    description:
      "Aerodrome chart PDF → WGS84 JSON with a y-flip-aware similarity fit, per-threshold residuals and a map explorer.",
    type: "website",
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("antialiased", fontMono.variable, "font-sans", inter.variable)}
    >
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  )
}
