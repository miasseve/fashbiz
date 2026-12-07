// Fonts are served from the project itself (src/app/fonts) instead of being
// fetched from Google Fonts at build time. Google sometimes answers with a
// newer link format ("/l/font?kit=…") that next/font/google 16.1.6 can't
// parse, which made Vercel builds fail at random. Same fonts, weights and
// styles as before (the Google "latin" files). Old setup, kept for reference:
// import { Montserrat, Playfair_Display, Lato, Instrument_Serif, Bricolage_Grotesque } from "next/font/google";
import localFont from "next/font/local";

import "./globals.css";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import Providers from "@/components/Providers";
import { defaultMetadata } from "@/lib/seo";
import { OrganizationJsonLd, WebSiteJsonLd } from "@/components/seo/JsonLd";

export const metadata = defaultMetadata;

// Was: Montserrat({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700"] })
const montserrat = localFont({
  src: [{ path: "./fonts/montserrat-latin-variable.woff2", weight: "300 700", style: "normal" }],
});

// Was: Playfair_Display({ subsets: ["latin"], weight: ["400", "700", "900"], style: ["normal", "italic"], variable: "--font-playfair" })
const playfair = localFont({
  src: [
    { path: "./fonts/playfair-display-latin-variable.woff2", weight: "400 900", style: "normal" },
    { path: "./fonts/playfair-display-latin-variable-italic.woff2", weight: "400 900", style: "italic" },
  ],
  variable: "--font-playfair",
});

// Was: Lato({ subsets: ["latin"], weight: ["300", "400", "700", "900"], variable: "--font-lato" })
const lato = localFont({
  src: [
    { path: "./fonts/lato-latin-300.woff2", weight: "300", style: "normal" },
    { path: "./fonts/lato-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/lato-latin-700.woff2", weight: "700", style: "normal" },
    { path: "./fonts/lato-latin-900.woff2", weight: "900", style: "normal" },
  ],
  variable: "--font-lato",
});

// 2hand2go pricing fonts
// Was: Instrument_Serif({ subsets: ["latin"], weight: ["400"], style: ["normal", "italic"], variable: "--font-instrument-serif" })
const instrumentSerif = localFont({
  src: [
    { path: "./fonts/instrument-serif-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-instrument-serif",
});

// Was: Bricolage_Grotesque({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-bricolage" })
const bricolage = localFont({
  src: [{ path: "./fonts/bricolage-grotesque-latin-variable.woff2", weight: "400 800", style: "normal" }],
  variable: "--font-bricolage",
});


export default function RootLayout({ children }) {
  return (
    <html lang="en-DK" className={`${montserrat.className} ${playfair.variable} ${lato.variable} ${instrumentSerif.variable} ${bricolage.variable}`}>
      <body suppressHydrationWarning >
        <OrganizationJsonLd />
        <WebSiteJsonLd />
        <Providers>{children}</Providers>
        <ToastContainer />
      </body>
    </html>
  );
}
